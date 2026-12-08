using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.ServiceModel;
using System.Text;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace MakerAttestation
{
    public sealed class WriteGuard : IPlugin
    {
        internal const string Marker = "MakerAttestation.TrustedRouter.v1";
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            bool marked = context.SharedVariables != null &&
                ((context.SharedVariables.Contains("tag") && Equals(context.SharedVariables["tag"], Marker)) ||
                (context.SharedVariables.Contains(Marker) && Equals(context.SharedVariables[Marker], true)));
            for (var parent = context.ParentContext; parent != null; parent = parent.ParentContext)
            {
                marked = marked || (parent.SharedVariables != null &&
                    ((parent.SharedVariables.Contains(Marker) && Equals(parent.SharedVariables[Marker], true)) ||
                    (parent.SharedVariables.Contains("tag") && Equals(parent.SharedVariables["tag"], Marker))));
                if (parent.MessageName == "msftcsa_Attestation" && marked) return;
            }
            // These standard tables run their per-record Create/Update steps
            // inside the merged bulk pipeline, including for single-row requests.
            if (context.MessageName == "CreateMultiple" || context.MessageName == "UpdateMultiple") return;
            var factory = (IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory));
            if (context.InputParameters == null || !context.InputParameters.Contains("Target") || !(context.InputParameters["Target"] is Entity))
                throw Contract.Error("Use normal Create or Update for attestation records (received " + context.MessageName + ").");
            new TableWrites(factory.CreateOrganizationService(context.InitiatingUserId),
                factory.CreateOrganizationService(null), context.InitiatingUserId)
                .Apply(context.MessageName, (Entity)context.InputParameters["Target"]);
        }
    }

    // Dataverse does not propagate in-memory Custom API SharedVariables to every
    // nested pipeline. Its documented read-only request tag crosses that boundary.
    internal sealed class MarkedService : IOrganizationService
    {
        readonly IOrganizationService inner;
        internal MarkedService(IOrganizationService inner) { this.inner = inner; }
        public OrganizationResponse Execute(OrganizationRequest request)
        {
            if (request is CreateRequest || request is UpdateRequest) request.Parameters["tag"] = WriteGuard.Marker;
            return inner.Execute(request);
        }
        public Guid Create(Entity entity) { return ((CreateResponse)Execute(new CreateRequest { Target = entity })).id; }
        public void Update(Entity entity) { Execute(new UpdateRequest { Target = entity }); }
        public Entity Retrieve(string table, Guid id, ColumnSet columns) { return inner.Retrieve(table, id, columns); }
        public EntityCollection RetrieveMultiple(QueryBase query) { return inner.RetrieveMultiple(query); }
        public void Delete(string table, Guid id) { throw Contract.Error("Deletion is not an API operation."); }
        public void Associate(string table, Guid id, Relationship relationship, EntityReferenceCollection entities) { throw new NotSupportedException(); }
        public void Disassociate(string table, Guid id, Relationship relationship, EntityReferenceCollection entities) { throw new NotSupportedException(); }
    }

    public sealed class AttestationPlugin : IPlugin
    {
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            if (context.MessageName != "msftcsa_Attestation" || context.Stage != 30 || context.Mode != 0 ||
                !context.IsInTransaction || context.UserId != context.InitiatingUserId)
                throw Contract.Error("Invalid API execution context.");
            var factory = (IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory));
            var trace = (ITracingService)provider.GetService(typeof(ITracingService));
            try
            {
                var input = context.InputParameters.Contains("Request") ? context.InputParameters["Request"] as string : null;
                if (input == null || input.Length > 2300000) throw Contract.Error("Request exceeds limit or is missing.");
                context.SharedVariables[WriteGuard.Marker] = true;
                var router = new Router(new MarkedService(factory.CreateOrganizationService(context.InitiatingUserId)),
                    new MarkedService(factory.CreateOrganizationService(null)), context.InitiatingUserId);
                context.OutputParameters["Response"] = Json.Stringify(router.Execute(Json.Parse(input)));
            }
            catch (InvalidPluginExecutionException) { throw; }
            catch (Exception error)
            {
                trace.Trace("Attestation failure: {0}", error);
                var fault = error as FaultException<OrganizationServiceFault>;
                if (fault != null) trace.Trace("Nested operation: {0}", fault.Detail.TraceText);
                throw Contract.Error("The operation failed. Refresh and retry; contact an administrator if it persists.");
            }
        }
    }

    internal sealed class Router
    {
        internal const string Campaign = "msftcsa_attestationcampaign", Item = "msftcsa_attestationitem";
        internal const int Preparing = 937670000, Active = 937670001, Closed = 937670002;
        readonly IOrganizationService caller, system;
        readonly Guid actor;
        readonly Dictionary<Guid, Entity> parents = new Dictionary<Guid, Entity>();
        static readonly string[] ResourceColumns = {
            "msftcsa_resourceidentifier", "msftcsa_resourcetype", "msftcsa_resourcename",
            "msftcsa_environmentkey", "msftcsa_environmentname", "msftcsa_responsibleobjectkey"
        };
        internal Router(IOrganizationService caller, IOrganizationService system, Guid actor)
        { this.caller = caller; this.system = system; this.actor = actor; }
        internal object Execute(object value)
        {
            var input = value as Dictionary<string, object>;
            if (input == null) throw Contract.Error("Expected command.");
            string operation = Contract.Text(Contract.Get(input, "operation"), 30);
            if (operation != "mine" && operation != "submit" && operation != "identity") Admin();
            switch (operation)
            {
                case "begin": return Begin(Contract.Object(input, "operation", "populationMode", "campaign", "expectedItems"));
                case "stage": return Stage(Contract.Object(input, "operation", "campaignId", "resources"));
                case "activate": return Activate(Contract.Object(input, "operation", "campaignId"));
                case "campaigns": return Campaigns(Contract.Object(input, "operation", "page"));
                case "track": return Items(Contract.Object(input, "operation", "campaignId", "page"), false);
                case "mine": return Items(Contract.Object(input, "operation", "campaignId", "page"), true);
                case "identity":
                    Contract.Object(input, "operation");
                    var identity = Actor();
                    return Contract.Map("userId", actor.ToString(), "objectId",
                        identity.GetAttributeValue<Guid>("azureactivedirectoryobjectid").ToString(), "displayName", Text(identity, "fullname"),
                        "canAdminister", CanAdminister());
                case "submit": return Submit(Contract.Object(input, "operation", "submission"));
                case "reopen": return Reopen(Contract.Object(input, "operation", "itemId"));
                case "close": return Close(Contract.Object(input, "operation", "campaignId"));
                default: throw Contract.Error("Unsupported operation.");
            }
        }
        void Admin()
        {
            if (!CanAdminister()) throw Contract.Error("Campaign administrator authority is required.");
        }
        internal bool CanAdminister()
        {
            var privileges = system.RetrieveMultiple(Query("privilege", "name", "prvWritemsftcsa_attestationcampaign"));
            if (privileges.Entities.Count != 1) throw Contract.Error("Campaign administrator privilege is unavailable.");
            // Unlike RetrieveUserPrivileges, the by-name message retains the full
            // effective depth inherited from owner/group team security roles.
            var request = new OrganizationRequest("RetrieveUserPrivilegeByPrivilegeName");
            request["UserId"] = actor;
            request["PrivilegeName"] = Text(privileges.Entities[0], "name");
            var response = system.Execute(request);
            var effective = response.Results["RolePrivileges"] as RolePrivilege[];
            if (effective == null) throw Contract.Error("Could not verify campaign administrator privileges.");
            return effective.Any(p => p.PrivilegeId == privileges.Entities[0].Id && p.Depth == PrivilegeDepth.Global);
        }
        static QueryExpression Query(string table, string column, object value)
        {
            var query = new QueryExpression(table) { ColumnSet = new ColumnSet(true) };
            query.Criteria.AddCondition(column, ConditionOperator.Equal, value);
            return query;
        }
        static string Text(Entity row, string column) { return row.GetAttributeValue<string>(column) ?? ""; }
        static int Number(Entity row, string column) { return row.GetAttributeValue<int>(column); }
        static int Option(Entity row, string column) { return row.GetAttributeValue<OptionSetValue>(column).Value; }
        static Guid Id(Dictionary<string, object> input, string name) { return new Guid(Contract.GuidText(Contract.Get(input, name))); }
        static string Phase(Entity row)
        {
            switch (Option(row, "msftcsa_phase"))
            {
                case Preparing: return "preparing";
                case Active: return "active";
                case Closed: return "closed";
                default: return "failed";
            }
        }
        static string Timestamp(Entity row, string column)
        {
            return row.Contains(column) ? row.GetAttributeValue<DateTime>(column).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") : null;
        }
        Entity Parent(Guid id, bool elevated = false)
        {
            Entity row;
            if (!parents.TryGetValue(id, out row))
            {
                row = (elevated ? system : caller).Retrieve(Campaign, id, new ColumnSet(true));
                parents.Add(id, row);
            }
            return row;
        }
        // Every mutation of an existing campaign/item is serialized on its parent.
        // A stale row version fails the whole Custom API transaction, never a partial batch.
        void Lock(Entity row, IOrganizationService service)
        {
            if (string.IsNullOrEmpty(row.RowVersion)) throw Contract.Error("Optimistic concurrency must be enabled.");
            var update = new Entity(Campaign, row.Id) { RowVersion = row.RowVersion };
            update["msftcsa_phase"] = row["msftcsa_phase"];
            service.Execute(new UpdateRequest { Target = update, ConcurrencyBehavior = ConcurrencyBehavior.IfRowVersionMatches });
        }
        object Begin(Dictionary<string, object> input)
        {
            string mode = Contract.Text(Contract.Get(input, "populationMode"), 30);
            bool query = mode == "query-request";
            if (!query && mode != "app-snapshot") throw Contract.Error("Unsupported population mode.");
            if (query && input.ContainsKey("expectedItems")) throw Contract.Error("Unexecuted requests cannot claim a count.");
            int? count = query ? (int?)null : Contract.Integer(Contract.Get(input, "expectedItems"), 1, int.MaxValue);
            var header = Contract.Header(Contract.Get(input, "campaign"), query);
            var row = new Entity(Campaign);
            row["msftcsa_requestkey"] = header["requestId"];
            row["msftcsa_tenantkey"] = header["tenantId"];
            row["msftcsa_name"] = header["title"];
            row["msftcsa_instructions"] = header["instructions"];
            row["msftcsa_sourcescope"] = Json.Stringify(header["scope"]);
            row["msftcsa_populationmode"] = new OptionSetValue(query ? Preparing + 1 : Preparing);
            row["msftcsa_schemaversion"] = 1;
            row["msftcsa_expecteditems"] = count.HasValue ? (object)count.Value : null;
            row["msftcsa_capturedon"] = query ? null : (object)DateTime.Parse((string)header["capturedAt"], CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal);
            row["msftcsa_capturediso"] = query ? null : header["capturedAt"];
            row["msftcsa_selectedsubset"] = !query && Equals(header["selection"], "selected");
            row["msftcsa_querydefinition"] = header.ContainsKey("query") ? Json.Stringify(header["query"]) : null;
            row["msftcsa_querytext"] = header.ContainsKey("query") ? ((Dictionary<string, object>)header["query"])["kql"] : null;
            var existing = caller.RetrieveMultiple(Query(Campaign, "msftcsa_requestkey", header["requestId"]));
            if (existing.Entities.Count > 0)
            {
                var previous = existing.Entities.Single();
                if (!Equivalent(previous, row)) throw Contract.Error("Conflicting creation request reuse.");
                return Contract.Map("campaignId", previous.Id.ToString(), "phase", Phase(previous));
            }
            row["msftcsa_phase"] = new OptionSetValue(Preparing);
            return Contract.Map("campaignId", caller.Create(row).ToString(), "phase", "preparing");
        }
        static bool Equivalent(Entity previous, Entity proposed)
        {
            foreach (var field in proposed.Attributes)
            {
                // Native Dataverse DateTime storage truncates fractional seconds;
                // the validated immutable ISO companion retains the original value.
                if (field.Key == "msftcsa_capturedon") continue;
                object old;
                previous.Attributes.TryGetValue(field.Key, out old);
                var a = old as OptionSetValue; var b = field.Value as OptionSetValue;
                if (a != null && b != null) { if (a.Value != b.Value) return false; }
                else if (old is string && field.Value is string)
                {
                    if (!string.Equals((string)old, (string)field.Value, field.Key == "msftcsa_resourceidentifier" ?
                        StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal)) return false;
                }
                else if (!Equals(old, field.Value) && !(old == null && Equals(field.Value, ""))) return false;
            }
            return true;
        }
        internal Entity User(string objectId)
        {
            var query = Query("systemuser", "azureactivedirectoryobjectid", new Guid(objectId));
            query.Criteria.AddCondition("isdisabled", ConditionOperator.Equal, false);
            query.Criteria.AddCondition("applicationid", ConditionOperator.Null);
            query.Criteria.AddCondition("accessmode", ConditionOperator.In, 0, 1);
            var rows = system.RetrieveMultiple(query).Entities;
            if (rows.Count != 1) throw Contract.Error("The responsible Entra identity is not one eligible enabled Dataverse user.");
            return rows[0];
        }
        Entity Actor()
        {
            var row = system.Retrieve("systemuser", actor, new ColumnSet("azureactivedirectoryobjectid", "fullname", "isdisabled", "applicationid", "accessmode"));
            var mode = row.GetAttributeValue<OptionSetValue>("accessmode");
            if (row.GetAttributeValue<bool>("isdisabled") || row.GetAttributeValue<Guid?>("applicationid").HasValue ||
                row.GetAttributeValue<Guid>("azureactivedirectoryobjectid") == Guid.Empty || mode == null ||
                (mode.Value != 0 && mode.Value != 1)) throw Contract.Error("An enabled interactive Dataverse user is required.");
            return row;
        }
        static Entity Snapshot(Dictionary<string, object> resource)
        {
            var row = new Entity(Item);
            var names = new[] { "id", "type", "name", "environmentId", "environmentName", "ownerId" };
            for (int i = 0; i < names.Length; i++) row[ResourceColumns[i]] = resource[names[i]];
            return row;
        }
        static void InScope(Entity parent, Dictionary<string, object> resource)
        {
            var scope = (Dictionary<string, object>)Json.Parse(Text(parent, "msftcsa_sourcescope"));
            if (Equals(scope["kind"], "selected") && !((List<object>)scope["environmentIds"]).Contains(resource["environmentId"]))
                throw Contract.Error("Resource is outside the campaign scope.");
        }
        IEnumerable<Entity> AllItems(Guid campaignId)
        {
            var query = Query(Item, "msftcsa_campaign", campaignId);
            query.AddOrder(Item + "id", OrderType.Ascending);
            query.PageInfo = new PagingInfo { Count = 200, PageNumber = 1 };
            while (true)
            {
                var page = caller.RetrieveMultiple(query);
                foreach (var row in page.Entities) yield return row;
                if (!page.MoreRecords) yield break;
                query.PageInfo.PageNumber++;
                query.PageInfo.PagingCookie = page.PagingCookie;
            }
        }
        object Stage(Dictionary<string, object> input)
        {
            var parent = Parent(Id(input, "campaignId"));
            if (Option(parent, "msftcsa_populationmode") != Preparing || Option(parent, "msftcsa_phase") != Preparing)
                throw Contract.Error("Only Preparing app snapshots accept staging.");
            var campaignOwner = parent.GetAttributeValue<EntityReference>("ownerid");
            if (campaignOwner == null || campaignOwner.LogicalName != "systemuser" || campaignOwner.Id != actor)
                throw Contract.Error("Only the owning campaign administrator can stage snapshots.");
            var resources = Contract.Get(input, "resources") as List<object>;
            if (resources == null || resources.Count < 1 || resources.Count > 200) throw Contract.Error("Stage between 1 and 200 resources.");
            Lock(parent, caller);
            int staged = AllItems(parent.Id).Count();
            var seen = new Dictionary<string, Entity>();
            foreach (object value in resources)
            {
                var resource = Contract.Resource(value);
                InScope(parent, resource);
                string key = Contract.Assignment(Text(parent, "msftcsa_tenantkey"), resource);
                var row = Snapshot(resource);
                var user = User((string)resource["ownerId"]);
                row["ownerid"] = new EntityReference("systemuser", user.Id);
                Entity previous;
                if (!seen.TryGetValue(key, out previous))
                {
                    var find = Query(Item, "msftcsa_campaign", parent.Id);
                    find.Criteria.AddCondition("msftcsa_assignmentkey", ConditionOperator.Equal, key);
                    find.Criteria.AddCondition("msftcsa_cycle", ConditionOperator.Equal, 1);
                    previous = caller.RetrieveMultiple(find).Entities.SingleOrDefault();
                }
                if (previous != null)
                {
                    if (!Equivalent(previous, row)) throw Contract.Error("Conflicting assignment snapshot.");
                    continue;
                }
                if (++staged > Number(parent, "msftcsa_expecteditems")) throw Contract.Error("Staging exceeds the declared unique item count.");
                row["msftcsa_campaign"] = parent.ToEntityReference();
                row["msftcsa_assignmentkey"] = key;
                row["msftcsa_cycle"] = 1;
                row["msftcsa_iscurrent"] = true;
                string name = (string)resource["name"];
                row["msftcsa_name"] = name.Substring(0, Math.Min(200, name.Length));
                row.Id = caller.Create(row);
                seen.Add(key, row);
            }
            return Contract.Map("campaignId", parent.Id.ToString(), "stagedCount", staged);
        }
        void VerifyOwner(Entity row)
        {
            var owner = row.GetAttributeValue<EntityReference>("ownerid");
            var responsible = User(Text(row, "msftcsa_responsibleobjectkey"));
            if (owner == null || owner.LogicalName != "systemuser" || owner.Id != responsible.Id) throw Contract.Error("Assignment ownership does not match the responsible user.");
            var access = (RetrievePrincipalAccessResponse)system.Execute(new RetrievePrincipalAccessRequest {
                Principal = owner, Target = row.ToEntityReference()
            });
            if ((access.AccessRights & AccessRights.ReadAccess) == 0) throw Contract.Error("The assigned user lacks item read access. Configure the maker role before activation.");
        }
        object Activate(Dictionary<string, object> input)
        {
            var parent = Parent(Id(input, "campaignId"));
            if (Option(parent, "msftcsa_phase") == Active) return Contract.Map("campaignId", parent.Id.ToString(), "phase", "active");
            if (Option(parent, "msftcsa_phase") != Preparing || Option(parent, "msftcsa_populationmode") != Preparing)
                throw Contract.Error("Only a complete app snapshot can activate.");
            Lock(parent, caller);
            int count = 0;
            foreach (var row in AllItems(parent.Id))
            {
                count++;
                if (Number(row, "msftcsa_cycle") != 1 || !row.GetAttributeValue<bool>("msftcsa_iscurrent") || row.Contains("msftcsa_decision"))
                    throw Contract.Error("Invalid initial assignment cycle.");
                VerifyOwner(row);
            }
            if (count < 1 || count != Number(parent, "msftcsa_expecteditems")) throw Contract.Error("Campaign is incomplete.");
            caller.Update(new Entity(Campaign, parent.Id) { ["msftcsa_phase"] = new OptionSetValue(Active) });
            return Contract.Map("campaignId", parent.Id.ToString(), "phase", "active");
        }
        static string PageKey(string op, Guid actor, Guid? campaign) { return op + ":" + actor.ToString() + ":" + campaign; }
        static void ApplyPage(QueryExpression query, Dictionary<string, object> input, string key)
        {
            query.PageInfo = new PagingInfo { Count = 200, PageNumber = 1 };
            if (!input.ContainsKey("page") || input["page"] == null) return;
            var text = Contract.Text(input["page"], 100000);
            var cursor = Contract.Object(Json.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(text))), "key", "number", "cookie");
            if (!Equals(Contract.Get(cursor, "key"), key)) throw Contract.Error("Page belongs to another request.");
            query.PageInfo.PageNumber = Contract.Integer(Contract.Get(cursor, "number"), 2, int.MaxValue);
            query.PageInfo.PagingCookie = Contract.Text(Contract.Get(cursor, "cookie"), 65536);
        }
        static string Next(EntityCollection page, QueryExpression query, string key)
        {
            if (!page.MoreRecords) return null;
            if (string.IsNullOrEmpty(page.PagingCookie)) throw Contract.Error("Server did not provide a paging cookie.");
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(Json.Stringify(Contract.Map("key", key, "number", query.PageInfo.PageNumber + 1, "cookie", page.PagingCookie))));
        }
        object Campaigns(Dictionary<string, object> input)
        {
            var query = new QueryExpression(Campaign) { ColumnSet = new ColumnSet(true) };
            query.AddOrder("createdon", OrderType.Descending);
            query.AddOrder(Campaign + "id", OrderType.Ascending);
            var key = PageKey("campaigns", actor, null);
            ApplyPage(query, input, key);
            var page = caller.RetrieveMultiple(query);
            return Contract.Map("campaigns", page.Entities.Select(row => Contract.Map("campaignId", row.Id.ToString(), "title", Text(row, "msftcsa_name"),
                "phase", Phase(row), "expectedItems", row.Contains("msftcsa_expecteditems") ? row["msftcsa_expecteditems"] : null,
                "capturedAt", row.Contains("msftcsa_capturediso") ? row["msftcsa_capturediso"] : Timestamp(row, "msftcsa_capturedon"),
                "populationMode", Option(row, "msftcsa_populationmode") == Preparing ? "app-snapshot" : "query-request",
                "scopeJson", Text(row, "msftcsa_sourcescope"), "queryText", Text(row, "msftcsa_querytext"), "createdAt", Timestamp(row, "createdon"))).ToArray(),
                "nextPage", Next(page, query, key));
        }
        object Items(Dictionary<string, object> input, bool mine)
        {
            Guid? campaign = input.ContainsKey("campaignId") ? (Guid?)Id(input, "campaignId") : null;
            if (!mine && !campaign.HasValue) throw Contract.Error("campaignId is required.");
            if (!mine) Parent(campaign.Value);
            var query = new QueryExpression(Item) { ColumnSet = new ColumnSet(true) };
            if (campaign.HasValue) query.Criteria.AddCondition("msftcsa_campaign", ConditionOperator.Equal, campaign.Value);
            if (mine)
            {
                var user = Actor();
                query.Criteria.AddCondition("ownerid", ConditionOperator.Equal, actor);
                query.Criteria.AddCondition("msftcsa_responsibleobjectkey", ConditionOperator.Equal, user.GetAttributeValue<Guid>("azureactivedirectoryobjectid").ToString());
            }
            query.AddOrder("createdon", OrderType.Ascending);
            query.AddOrder(Item + "id", OrderType.Ascending);
            string key = PageKey(mine ? "mine" : "track", actor, campaign);
            ApplyPage(query, input, key);
            var page = caller.RetrieveMultiple(query);
            return Contract.Map("items", page.Entities.Select(row => View(row, !mine)).ToArray(), "nextPage", Next(page, query, key));
        }
        Dictionary<string, object> View(Entity row, bool admin)
        {
            var parent = Parent(row.GetAttributeValue<EntityReference>("msftcsa_campaign").Id, true);
            var decision = row.GetAttributeValue<OptionSetValue>("msftcsa_decision");
            var result = Contract.Map("itemId", row.Id.ToString(), "campaignId", parent.Id.ToString(), "campaignTitle", Text(parent, "msftcsa_name"),
                "instructions", Text(parent, "msftcsa_instructions"), "resourceId", Text(row, "msftcsa_resourceidentifier"),
                "resourceName", Text(row, "msftcsa_resourcename"), "resourceType", Text(row, "msftcsa_resourcetype"),
                "environmentId", Text(row, "msftcsa_environmentkey"), "environmentName", Text(row, "msftcsa_environmentname"),
                "cycle", Number(row, "msftcsa_cycle"), "isCurrent", row.GetAttributeValue<bool>("msftcsa_iscurrent"),
                "choice", decision == null ? null : new[] { "keep", "retire", "not-mine" }[decision.Value - Preparing],
                "comment", Text(row, "msftcsa_comment"), "submittedAt", Timestamp(row, "msftcsa_submittedon"), "campaignPhase", Phase(parent));
            result.Add("ownerId", Text(row, "msftcsa_responsibleobjectkey"));
            if (admin)
            {
                var respondent = row.GetAttributeValue<EntityReference>("msftcsa_submittedby");
                result.Add("submittedBy", respondent == null ? null : respondent.Id.ToString());
            }
            return result;
        }
        object Submit(Dictionary<string, object> input)
        {
            var submission = Contract.Object(Contract.Get(input, "submission"), "schemaVersion", "requestId", "itemId", "cycle", "choice", "comment");
            Contract.Version(submission);
            string request = Contract.GuidText(Contract.Get(submission, "requestId"));
            int cycle = Contract.Integer(Contract.Get(submission, "cycle"), 1, int.MaxValue);
            string choice = Contract.Text(Contract.Get(submission, "choice"), 20);
            int decision = Array.IndexOf(new[] { "keep", "retire", "not-mine" }, choice);
            if (decision < 0) throw Contract.Error("Invalid decision.");
            string comment = Contract.Text(Contract.Get(submission, "comment"), 10000, true);
            var user = Actor();
            var row = caller.Retrieve(Item, Id(submission, "itemId"), new ColumnSet(true));
            if (row.GetAttributeValue<EntityReference>("ownerid").LogicalName != "systemuser" ||
                row.GetAttributeValue<EntityReference>("ownerid").Id != actor ||
                Text(row, "msftcsa_responsibleobjectkey") != user.GetAttributeValue<Guid>("azureactivedirectoryobjectid").ToString() ||
                Number(row, "msftcsa_cycle") != cycle) throw Contract.Error("This assignment cycle does not belong to the caller.");
            // A retry remains successful after closure/reopen, but may never alter history.
            if (row.Contains("msftcsa_submissionkey"))
            {
                if (Text(row, "msftcsa_submissionkey") != request || Option(row, "msftcsa_decision") != Preparing + decision ||
                    Text(row, "msftcsa_comment") != comment || row.GetAttributeValue<EntityReference>("msftcsa_submittedby") == null ||
                    row.GetAttributeValue<EntityReference>("msftcsa_submittedby").Id != actor) throw Contract.Error("This cycle already has a final response.");
                return Contract.Map("item", View(row, false));
            }
            var parent = Parent(row.GetAttributeValue<EntityReference>("msftcsa_campaign").Id, true);
            if (Option(parent, "msftcsa_phase") != Active || !row.GetAttributeValue<bool>("msftcsa_iscurrent") || row.Contains("msftcsa_decision"))
                throw Contract.Error("Only a pending current item in an Active campaign accepts a response.");
            Lock(parent, system);
            var update = new Entity(Item, row.Id) { RowVersion = row.RowVersion };
            update["msftcsa_decision"] = new OptionSetValue(Preparing + decision);
            update["msftcsa_comment"] = comment;
            update["msftcsa_submissionkey"] = request;
            var acceptedAt = DateTime.UtcNow;
            update["msftcsa_submittedon"] = acceptedAt.AddTicks(-(acceptedAt.Ticks % TimeSpan.TicksPerSecond));
            update["msftcsa_submittedby"] = new EntityReference("systemuser", actor);
            system.Execute(new UpdateRequest { Target = update, ConcurrencyBehavior = ConcurrencyBehavior.IfRowVersionMatches });
            foreach (var field in update.Attributes) row[field.Key] = field.Value;
            return Contract.Map("item", View(row, false));
        }
        object Reopen(Dictionary<string, object> input)
        {
            var old = caller.Retrieve(Item, Id(input, "itemId"), new ColumnSet(true));
            var parent = Parent(old.GetAttributeValue<EntityReference>("msftcsa_campaign").Id);
            int next = checked(Number(old, "msftcsa_cycle") + 1);
            var query = Query(Item, "msftcsa_campaign", parent.Id);
            query.Criteria.AddCondition("msftcsa_assignmentkey", ConditionOperator.Equal, Text(old, "msftcsa_assignmentkey"));
            query.Criteria.AddCondition("msftcsa_cycle", ConditionOperator.Equal, next);
            var successor = caller.RetrieveMultiple(query).Entities.SingleOrDefault();
            if (successor != null) return Contract.Map("itemId", successor.Id.ToString(), "cycle", next);
            if (Option(parent, "msftcsa_phase") != Active || !old.GetAttributeValue<bool>("msftcsa_iscurrent"))
                throw Contract.Error("Only a current item in an Active campaign can reopen.");
            VerifyOwner(old);
            Lock(parent, caller);
            var update = new Entity(Item, old.Id) { RowVersion = old.RowVersion };
            update["msftcsa_iscurrent"] = false;
            caller.Execute(new UpdateRequest { Target = update, ConcurrencyBehavior = ConcurrencyBehavior.IfRowVersionMatches });
            var row = new Entity(Item);
            foreach (string field in ResourceColumns.Concat(new[] { "msftcsa_campaign", "msftcsa_assignmentkey", "ownerid", "msftcsa_name" }))
                row[field] = old[field];
            row["msftcsa_cycle"] = next;
            row["msftcsa_iscurrent"] = true;
            return Contract.Map("itemId", caller.Create(row).ToString(), "cycle", next);
        }
        object Close(Dictionary<string, object> input)
        {
            var parent = Parent(Id(input, "campaignId"));
            if (Option(parent, "msftcsa_phase") != Closed)
            {
                Lock(parent, caller);
                caller.Update(new Entity(Campaign, parent.Id) { ["msftcsa_phase"] = new OptionSetValue(Closed) });
            }
            return Contract.Map("campaignId", parent.Id.ToString(), "phase", "closed");
        }
    }
}
