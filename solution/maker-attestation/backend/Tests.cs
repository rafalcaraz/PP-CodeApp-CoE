using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.Remoting.Messaging;
using System.Runtime.Remoting.Proxies;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace MakerAttestation
{
    internal sealed class FakeService : IOrganizationService
    {
        internal readonly Dictionary<Guid, Entity> Rows = new Dictionary<Guid, Entity>();
        internal bool IsAdmin = true, HasRead = true, HasWrite = true, Conflict, TeamAdmin;
        internal PrivilegeDepth AdminDepth = PrivilegeDepth.Global;
        internal int Writes;
        internal readonly List<string> MutationTags = new List<string>();
        internal readonly Guid Privilege = Guid.NewGuid();
        internal static Entity Clone(Entity row)
        {
            var copy = new Entity(row.LogicalName, row.Id) { RowVersion = row.RowVersion };
            foreach (var pair in row.Attributes) copy[pair.Key] = pair.Value;
            return copy;
        }
        public Guid Create(Entity row)
        {
            if (row.Id == Guid.Empty) row.Id = Guid.NewGuid();
            var copy = Clone(row);
            copy.RowVersion = "1";
            if (!copy.Contains("createdon")) copy["createdon"] = DateTime.UtcNow;
            if (copy.Contains("msftcsa_capturedon") && copy["msftcsa_capturedon"] is DateTime)
            {
                var captured = (DateTime)copy["msftcsa_capturedon"];
                copy["msftcsa_capturedon"] = captured.AddTicks(-(captured.Ticks % TimeSpan.TicksPerSecond));
            }
            Rows.Add(row.Id, copy); Writes++;
            return row.Id;
        }
        public Entity Retrieve(string table, Guid id, ColumnSet columns) { return Clone(Rows[id]); }
        public void Update(Entity update)
        {
            var row = Rows[update.Id];
            foreach (var pair in update.Attributes) row[pair.Key] = pair.Value;
            row.RowVersion = (int.Parse(row.RowVersion) + 1).ToString(); Writes++;
        }
        static object Value(Entity row, string name)
        {
            if (name == row.LogicalName + "id") return row.Id;
            object value;
            row.Attributes.TryGetValue(name, out value);
            var option = value as OptionSetValue;
            if (option != null) return option.Value;
            var reference = value as EntityReference;
            return reference == null ? value : reference.Id;
        }
        public EntityCollection RetrieveMultiple(QueryBase value)
        {
            var query = (QueryExpression)value;
            if (query.EntityName == "privilege")
                return new EntityCollection(new List<Entity> { new Entity("privilege", Privilege) { ["name"] = "prvWritemsftcsa_AttestationCampaign" } });
            IEnumerable<Entity> rows = Rows.Values.Where(r => r.LogicalName == query.EntityName);
            foreach (var condition in query.Criteria.Conditions)
            {
                var c = condition;
                rows = rows.Where(r => c.Operator == ConditionOperator.Null ? Value(r, c.AttributeName) == null :
                    c.Operator == ConditionOperator.In ? c.Values.Contains(Value(r, c.AttributeName)) :
                    Equals(Value(r, c.AttributeName), c.Values[0]));
            }
            var matches = rows.Select(Clone).ToList();
            if (query.PageInfo != null && query.PageInfo.Count > 0)
            {
                int skip = (query.PageInfo.PageNumber - 1) * query.PageInfo.Count;
                bool more = skip + query.PageInfo.Count < matches.Count;
                return new EntityCollection(matches.Skip(skip).Take(query.PageInfo.Count).ToList()) {
                    MoreRecords = more, PagingCookie = more ? "fake-server-cookie" : null
                };
            }
            return new EntityCollection(matches);
        }
        public OrganizationResponse Execute(OrganizationRequest request)
        {
            if (request is CreateRequest || request is UpdateRequest)
                MutationTags.Add(request.Parameters.Contains("tag") ? (string)request["tag"] : null);
            var create = request as CreateRequest;
            if (create != null)
            {
                var result = new CreateResponse();
                result.Results["id"] = Create(create.Target);
                return result;
            }
            if (request.RequestName == "RetrieveUserPrivilegeByPrivilegeName")
            {
                if (!Equals(request["PrivilegeName"], "prvWritemsftcsa_AttestationCampaign"))
                    throw new Exception("Wrong privilege-name authorization check.");
                var result = new OrganizationResponse();
                var effective = new List<RolePrivilege>();
                if (IsAdmin) effective.Add(new RolePrivilege { PrivilegeId = Privilege, Depth = AdminDepth });
                if (TeamAdmin) effective.Add(new RolePrivilege { PrivilegeId = Privilege, Depth = PrivilegeDepth.Global });
                result.Results["RolePrivileges"] = effective.ToArray();
                return result;
            }
            if (request is RetrieveUserPrivilegesRequest)
            {
                var result = new RetrieveUserPrivilegesResponse();
                result.Results["RolePrivileges"] = IsAdmin ? new[] { new RolePrivilege { PrivilegeId = Privilege, Depth = PrivilegeDepth.Global } } : new RolePrivilege[0];
                return result;
            }
            if (request is RetrievePrincipalAccessRequest)
            {
                var result = new RetrievePrincipalAccessResponse();
                result.Results["AccessRights"] = (HasRead ? AccessRights.ReadAccess : AccessRights.None) |
                    (HasWrite ? AccessRights.WriteAccess : AccessRights.None);
                return result;
            }
            var update = request as UpdateRequest;
            if (update != null)
            {
                if (update.ConcurrencyBehavior == ConcurrencyBehavior.IfRowVersionMatches &&
                    (update.Target.RowVersion != Rows[update.Target.Id].RowVersion || Conflict))
                    throw Contract.Error("Stale row version.");
                Update(update.Target);
                return new UpdateResponse();
            }
            throw new NotSupportedException(request.RequestName);
        }
        public void Delete(string name, Guid id) { throw new NotSupportedException(); }
        public void Associate(string name, Guid id, Relationship rel, EntityReferenceCollection entities) { throw new NotSupportedException(); }
        public void Disassociate(string name, Guid id, Relationship rel, EntityReferenceCollection entities) { throw new NotSupportedException(); }
    }
    internal sealed class Proxy : RealProxy
    {
        readonly Dictionary<string, object> values;
        internal Proxy(Dictionary<string, object> values) : base(typeof(IPluginExecutionContext)) { this.values = values; }
        public override IMessage Invoke(IMessage message)
        {
            var call = (IMethodCallMessage)message;
            object value;
            values.TryGetValue(call.MethodName.Substring(4), out value);
            return new ReturnMessage(value, null, 0, call.LogicalCallContext, call);
        }
        internal static IPluginExecutionContext Context(params object[] pairs)
        { return (IPluginExecutionContext)new Proxy(Contract.Map(pairs)).GetTransparentProxy(); }
    }
    internal sealed class Provider : IServiceProvider
    {
        readonly IPluginExecutionContext context;
        internal Provider(IPluginExecutionContext context) { this.context = context; }
        public object GetService(Type type) { return type == typeof(IPluginExecutionContext) ? context : null; }
    }
    internal static class Tests
    {
        static readonly Guid Actor = new Guid("11111111-1111-4111-8111-111111111111");
        const string Entra = "22222222-2222-4222-8222-222222222222";
        const string Environment = "33333333-3333-4333-8333-333333333333";
        static readonly Guid Campaign = new Guid("44444444-4444-4444-8444-444444444444");
        static readonly Guid Item = new Guid("55555555-5555-4555-8555-555555555555");
        static int passed;
        static FakeService Seed(bool active = true)
        {
            var fake = new FakeService();
            fake.Create(new Entity("systemuser", Actor) {
                ["azureactivedirectoryobjectid"] = new Guid(Entra), ["isdisabled"] = false, ["accessmode"] = new OptionSetValue(0), ["fullname"] = "Synthetic User"
            });
            fake.Create(new Entity(Router.Campaign, Campaign) {
                ["msftcsa_name"] = "Synthetic", ["msftcsa_instructions"] = "Please respond",
                ["msftcsa_sourcescope"] = "{\"kind\":\"all\"}", ["msftcsa_querytext"] = "PRIVATE QUERY",
                ["msftcsa_tenantkey"] = Entra, ["msftcsa_phase"] = new OptionSetValue(active ? Router.Active : Router.Preparing),
                ["msftcsa_populationmode"] = new OptionSetValue(Router.Preparing), ["msftcsa_expecteditems"] = 1,
                ["ownerid"] = new EntityReference("systemuser", Actor)
            });
            fake.Create(new Entity(Router.Item, Item) {
                ["msftcsa_campaign"] = new EntityReference(Router.Campaign, Campaign),
                ["msftcsa_assignmentkey"] = "hash", ["msftcsa_cycle"] = 1, ["msftcsa_iscurrent"] = true,
                ["ownerid"] = new EntityReference("systemuser", Actor), ["msftcsa_responsibleobjectkey"] = Entra,
                ["msftcsa_resourceidentifier"] = "resource", ["msftcsa_resourcetype"] = Contract.Types[0],
                ["msftcsa_resourcename"] = "Resource", ["msftcsa_environmentkey"] = Environment,
                ["msftcsa_environmentname"] = "Synthetic environment", ["msftcsa_name"] = "Resource"
            });
            return fake;
        }
        static Dictionary<string, object> Run(FakeService fake, Dictionary<string, object> input, Guid? actor = null)
        {
            // Simulate the platform rollback boundary around each synchronous Custom API.
            var snapshot = fake.Rows.ToDictionary(p => p.Key, p => FakeService.Clone(p.Value));
            try { return (Dictionary<string, object>)new Router(fake, fake, actor ?? Actor).Execute(Json.Parse(Json.Stringify(input))); }
            catch { fake.Rows.Clear(); foreach (var pair in snapshot) fake.Rows.Add(pair.Key, pair.Value); throw; }
        }
        static Dictionary<string, object> Command(string operation) { return Contract.Map("operation", operation, "campaignId", Campaign.ToString()); }
        static Dictionary<string, object> Submission(string request = "66666666-6666-4666-8666-666666666666", string choice = "keep", string comment = "Comment")
        { return Contract.Map("operation", "submit", "submission", Contract.Map("schemaVersion", 1, "requestId", request, "itemId", Item.ToString(), "cycle", 1, "choice", choice, "comment", comment)); }
        static Dictionary<string, object> Resource(string name = "Resource", string id = "Resource-ID", string environment = Environment)
        { return Contract.Map("id", id, "type", Contract.Types[0], "name", name, "environmentId", environment, "environmentName", "Synthetic", "ownerId", Entra); }
        static Dictionary<string, object> Begin(bool query = false)
        {
            var header = Contract.Map("schemaVersion", 1, "requestId", "77777777-7777-4777-8777-777777777777", "tenantId", Entra,
                "title", "Test campaign", "instructions", "", "scope", Contract.Map("kind", "selected", "environmentIds", new[] { Environment }));
            if (query)
            {
                header.Add("populationMode", "query-request");
                header.Add("query", Contract.Map("schemaVersion", 1, "provider", "power-platform-query-resources", "authoredDefinitionJson", "{}",
                    "boundClausesJson", "[{\"$type\":\"x\"}]", "initialOptions", Contract.Map("Top", 100, "Skip", 0, "SkipToken", ""), "kql", "query"));
            }
            else
            {
                header.Add("capturedAt", "2026-01-01T00:00:00.123Z");
                header.Add("selection", "selected");
                header.Add("inventoryComplete", true);
            }
            var command = Contract.Map("operation", "begin", "populationMode", query ? "query-request" : "app-snapshot", "campaign", header);
            if (!query) command.Add("expectedItems", 1);
            return command;
        }
        static void Assert(bool value) { if (!value) throw new Exception("Assertion failed."); }
        static void Denied(Action operation)
        {
            try { operation(); }
            catch (InvalidPluginExecutionException) { return; }
            throw new Exception("Expected rejection.");
        }
        static void Test(string name, Action operation)
        {
            operation(); passed++; Console.WriteLine("PASS " + name);
        }
        public static int Main()
        {
            Test("maker cannot call any admin command", () => {
                foreach (string op in new[] { "begin", "stage", "activate", "campaigns", "track", "reopen", "close" }) {
                    var fake = Seed(); fake.IsAdmin = false;
                    Denied(() => Run(fake, Command(op)));
                }
            });
            Test("owner and Entra identity both required", () => {
                var fake = Seed();
                fake.Rows[Item]["msftcsa_responsibleobjectkey"] = Guid.NewGuid().ToString();
                Denied(() => Run(fake, Submission()));
                fake = Seed(); fake.Rows[Item]["ownerid"] = new EntityReference("systemuser", Guid.NewGuid());
                Denied(() => Run(fake, Submission()));
            });
            Test("disabled and application users cannot respond", () => {
                var fake = Seed(); fake.Rows[Actor]["isdisabled"] = true;
                Denied(() => Run(fake, Submission()));
                fake = Seed(); fake.Rows[Actor]["applicationid"] = Guid.NewGuid();
                Denied(() => Run(fake, Submission()));
            });
            Test("identity uses only initial server caller and rejects browser identity parameters", () => {
                var fake = Seed(); fake.IsAdmin = false;
                var command = Contract.Map("operation", "identity");
                var identity = Run(fake, command);
                Assert(Equals(identity["userId"], Actor.ToString()) && Equals(identity["objectId"], Entra) &&
                    Equals(identity["displayName"], "Synthetic User") && Equals(identity["canAdminister"], false) && identity.Count == 4);
                command.Add("userId", Guid.NewGuid().ToString());
                Denied(() => Run(fake, command));
                fake.Rows[Actor]["isdisabled"] = true;
                Denied(() => Run(fake, Contract.Map("operation", "identity")));
                fake.Rows[Actor]["isdisabled"] = false; fake.Rows[Actor]["applicationid"] = Guid.NewGuid();
                Denied(() => Run(fake, Contract.Map("operation", "identity")));
            });
            Test("identity capability and all administrative commands share effective privilege-depth authorization", () => {
                var fake = Seed();
                Assert(Equals(Run(fake, Contract.Map("operation", "identity"))["canAdminister"], true));
                Run(fake, Contract.Map("operation", "campaigns"));
                fake.AdminDepth = PrivilegeDepth.Basic;
                Assert(Equals(Run(fake, Contract.Map("operation", "identity"))["canAdminister"], false));
                Denied(() => Run(fake, Contract.Map("operation", "campaigns")));
                fake.IsAdmin = false; fake.TeamAdmin = true;
                Assert(Equals(Run(fake, Contract.Map("operation", "identity"))["canAdminister"], true));
                foreach (string op in new[] { "campaigns", "track", "close" }) {
                    var command = op == "campaigns" ? Contract.Map("operation", op) : Command(op);
                    Run(fake, command);
                }
                fake.TeamAdmin = false;
                Assert(Equals(Run(fake, Contract.Map("operation", "identity"))["canAdminister"], false));
                foreach (string op in new[] { "campaigns", "track", "reopen", "close" })
                    Denied(() => Run(fake, op == "campaigns" ? Contract.Map("operation", op) : Command(op)));
            });
            Test("submission requires Active/current/pending cycle", () => {
                var fake = Seed(false); Denied(() => Run(fake, Submission()));
                fake = Seed(); fake.Rows[Item]["msftcsa_iscurrent"] = false; Denied(() => Run(fake, Submission()));
                fake = Seed(); fake.Rows[Item]["msftcsa_cycle"] = 2; Denied(() => Run(fake, Submission()));
            });
            Test("accepted retries are exact and preserve actor/time after closure", () => {
                var fake = Seed(); Run(fake, Submission());
                var time = fake.Rows[Item]["msftcsa_submittedon"]; int writes = fake.Writes;
                Run(fake, Command("close")); writes = fake.Writes; Run(fake, Submission());
                Assert(fake.Writes == writes && Equals(fake.Rows[Item]["msftcsa_submittedon"], time));
                Assert(fake.Rows[Item].GetAttributeValue<EntityReference>("msftcsa_submittedby").Id == Actor);
                Denied(() => Run(fake, Submission(choice: "retire")));
                Denied(() => Run(fake, Submission(comment: "Changed")));
                Denied(() => Run(fake, Submission(Guid.NewGuid().ToString())));
            });
            Test("concurrency failure cannot accept a response", () => {
                var fake = Seed(); fake.Conflict = true;
                Denied(() => Run(fake, Submission()));
                Assert(!fake.Rows[Item].Contains("msftcsa_decision"));
            });
            Test("mine projects safe context only and filters ownership", () => {
                var fake = Seed();
                var result = Run(fake, Contract.Map("operation", "mine"));
                string json = Json.Stringify(result);
                Assert(json.Contains("campaignPhase") && json.Contains("\"nextPage\":null") && !json.Contains("PRIVATE QUERY") &&
                    !json.Contains("scope") && json.Contains("\"ownerId\":\"" + Entra + "\""));
                fake.Rows[Item]["ownerid"] = new EntityReference("systemuser", Guid.NewGuid());
                Assert(!Json.Stringify(Run(fake, Contract.Map("operation", "mine"))).Contains("resourceId"));
            });
            Test("paged mine retains caller filters and rejects cursors from another campaign or operation", () => {
                var fake = Seed();
                for (int index = 1; index < 201; index++) {
                    var row = FakeService.Clone(fake.Rows[Item]); row.Id = Guid.NewGuid(); fake.Create(row);
                }
                var first = Run(fake, Contract.Map("operation", "mine"));
                Assert(((object[])first["items"]).Length == 200 && first["nextPage"] is string);
                var second = Run(fake, Contract.Map("operation", "mine", "page", first["nextPage"]));
                Assert(((object[])second["items"]).Length == 1 && second["nextPage"] == null);
                Denied(() => Run(fake, Contract.Map("operation", "mine", "campaignId", Campaign.ToString(), "page", first["nextPage"])));
                Denied(() => Run(fake, Contract.Map("operation", "track", "campaignId", Campaign.ToString(), "page", first["nextPage"])));
            });
            Test("activation follows every population page instead of assuming one batch is complete", () => {
                var fake = Seed(false);
                for (int index = 1; index < 201; index++) {
                    var row = FakeService.Clone(fake.Rows[Item]); row.Id = Guid.NewGuid(); fake.Create(row);
                }
                fake.Rows[Campaign]["msftcsa_expecteditems"] = 201;
                Assert(Equals(Run(fake, Command("activate"))["phase"], "active"));
            });
            Test("reopen preserves answers and old id always returns immediate successor", () => {
                var fake = Seed(); Run(fake, Submission());
                var command = Contract.Map("operation", "reopen", "itemId", Item.ToString());
                var first = Run(fake, command); Guid successor = new Guid((string)first["itemId"]);
                Assert(!fake.Rows[Item].GetAttributeValue<bool>("msftcsa_iscurrent") && fake.Rows[Item].Contains("msftcsa_decision"));
                Assert(!fake.Rows[successor].Contains("msftcsa_decision") && !fake.Rows[successor].Contains("msftcsa_submissionkey"));
                Run(fake, Contract.Map("operation", "reopen", "itemId", successor.ToString()));
                Assert(Equals(Run(fake, command)["itemId"], first["itemId"]));
                Assert(fake.Rows.Values.Count(r => r.LogicalName == Router.Item) == 3);
                Run(fake, Submission());
            });
            Test("incomplete or unreadable campaigns cannot activate", () => {
                var fake = Seed(false); fake.Rows[Campaign]["msftcsa_expecteditems"] = 2;
                Denied(() => Run(fake, Command("activate")));
                fake = Seed(false); fake.HasRead = false; Denied(() => Run(fake, Command("activate")));
                fake = Seed(false); Run(fake, Command("activate"));
                Assert(fake.Rows[Campaign].GetAttributeValue<OptionSetValue>("msftcsa_phase").Value == Router.Active);
            });
            Test("strict request and submission fields", () => {
                var fake = Seed(); var command = Submission(); command.Add("actor", Actor.ToString());
                Denied(() => Run(fake, command));
                command = Submission(); ((Dictionary<string, object>)command["submission"]).Add("submittedAt", "forged");
                Denied(() => Run(fake, command));
            });
            Test("begin request identity is immutable, including expected count", () => {
                var fake = Seed(); var first = Run(fake, Begin());
                Assert(Equals(first["campaignId"], Run(fake, Begin())["campaignId"]));
                var changed = Begin(); changed["expectedItems"] = 2;
                Denied(() => Run(fake, changed));
                changed = Begin(); ((Dictionary<string, object>)changed["campaign"])["title"] = "Changed";
                Denied(() => Run(fake, changed));
                changed = Begin(); ((Dictionary<string, object>)changed["campaign"])["capturedAt"] = "2026-01-01T00:00:00.124Z";
                Denied(() => Run(fake, changed));
            });
            Test("query requests store no invented capture/count and cannot stage or activate", () => {
                var fake = Seed(); var created = Run(fake, Begin(true)); var id = new Guid((string)created["campaignId"]);
                var row = fake.Rows[id];
                Assert(row["msftcsa_expecteditems"] == null && row["msftcsa_capturedon"] == null);
                var command = Contract.Map("operation", "stage", "campaignId", id.ToString(), "resources", new[] { Resource() });
                Denied(() => Run(fake, command));
                Denied(() => Run(fake, Contract.Map("operation", "activate", "campaignId", id.ToString())));
            });
            Test("stage is exact idempotent and preserves source identifier casing", () => {
                var fake = Seed(false); fake.Rows.Remove(Item);
                var command = Command("stage"); command["resources"] = new[] { Resource(), Resource(id: "resource-id") };
                Assert(Equals(Run(fake, command)["stagedCount"], 1));
                Assert(Equals(Run(fake, command)["stagedCount"], 1));
                var item = fake.Rows.Values.Single(r => r.LogicalName == Router.Item);
                Assert(Equals(item["msftcsa_resourceidentifier"], "Resource-ID"));
                command["resources"] = new[] { Resource(name: "Conflicting") };
                Denied(() => Run(fake, command));
                Assert(fake.Rows.Values.Count(r => r.LogicalName == Router.Item) == 1);
            });
            Test("stage rejects scope escape, overshoot, unresolved users and nonowner admins", () => {
                var fake = Seed(false); fake.Rows.Remove(Item);
                fake.Rows[Campaign]["msftcsa_sourcescope"] = Json.Stringify(Contract.Map("kind", "selected", "environmentIds", new[] { Environment }));
                var command = Command("stage"); command["resources"] = new[] { Resource(environment: Guid.NewGuid().ToString()) };
                Denied(() => Run(fake, command));
                command["resources"] = new[] { Resource(), Resource(id: "Second") };
                Denied(() => Run(fake, command));
                Assert(!fake.Rows.Values.Any(r => r.LogicalName == Router.Item));
                command["resources"] = new[] { Resource() };
                fake.Rows[Actor]["isdisabled"] = true; Denied(() => Run(fake, command));
                fake.Rows[Actor]["isdisabled"] = false;
                fake.Rows[Campaign]["ownerid"] = new EntityReference("systemuser", Guid.NewGuid());
                Denied(() => Run(fake, command));
            });
            Test("assignment hash has canonical case/environment/type identity", () => {
                var first = Contract.Resource(Json.Parse(Json.Stringify(Resource())));
                var second = Contract.Resource(Json.Parse(Json.Stringify(Resource(id: "resource-id"))));
                Assert(Contract.Assignment(Entra, first) == Contract.Assignment(Entra, second));
                second["environmentId"] = Guid.NewGuid().ToString();
                Assert(Contract.Assignment(Entra, first) != Contract.Assignment(Entra, second));
                Assert(Contract.Assignment(Entra, first).Length == 64);
            });
            Test("JSON preserves nested query fields and JSON.stringify surrogate behavior", () => {
                var input = Contract.Map("$type", "x", "emoji", "\ud83d\ude00", "isolated", "\ud800", "control", "\n\t");
                string json = Json.Stringify(input);
                Assert(json.Contains("\"$type\":\"x\"") && json.Contains("\ud83d\ude00") && json.Contains("\\ud800") && json.Contains("\\n\\t"));
                var parsed = (Dictionary<string, object>)Json.Parse("{\"$type\":\"x\",\"a-b\":true}");
                Assert(Equals(parsed["$type"], "x") && Equals(parsed["a-b"], true));
            });
            Test("query archive preserves exact strings and rejects continuation", () => {
                var query = Contract.Map("schemaVersion", 1, "provider", "power-platform-query-resources", "authoredDefinitionJson", "{ \"x\":1 }",
                    "boundClausesJson", "[{\"$type\":\"x\"}]", "initialOptions", Contract.Map("Top", 100, "Skip", 0, "SkipToken", ""), "kql", " Query ");
                var parsed = Contract.Query(Json.Parse(Json.Stringify(query)));
                Assert(Equals(parsed["authoredDefinitionJson"], query["authoredDefinitionJson"]));
                ((Dictionary<string, object>)query["initialOptions"])["Skip"] = 1;
                Denied(() => Contract.Query(Json.Parse(Json.Stringify(query))));
            });
            Test("ordinary updates allow the assigned maker to edit answers while open", () => {
                var fake = Seed(); fake.IsAdmin = false;
                var writes = new TableWrites(fake, fake, Actor);
                var update = new Entity(Router.Item, Item) {
                    ["msftcsa_decision"] = new OptionSetValue(Router.Preparing),
                    ["msftcsa_comment"] = "First response", ["msftcsa_submissionkey"] = Guid.NewGuid().ToString(),
                    ["modifiedon"] = DateTime.UtcNow, ["modifiedby"] = new EntityReference("systemuser", Actor),
                    ["modifiedonbehalfby"] = null
                };
                writes.Apply("Update", update); fake.Update(update);
                update = new Entity(Router.Item, Item) {
                    ["msftcsa_decision"] = new OptionSetValue(Router.Preparing + 1),
                    ["msftcsa_comment"] = "Changed response", ["msftcsa_submissionkey"] = Guid.NewGuid().ToString()
                };
                writes.Apply("Update", update); fake.Update(update);
                Assert(((OptionSetValue)fake.Rows[Item]["msftcsa_decision"]).Value == Router.Preparing + 1 &&
                    Equals(fake.Rows[Item]["msftcsa_comment"], "Changed response") &&
                    ((EntityReference)fake.Rows[Item]["msftcsa_submittedby"]).Id == Actor);
                fake.Rows[Campaign]["msftcsa_phase"] = new OptionSetValue(Router.Closed);
                Denied(() => writes.Apply("Update", update));
            });
            Test("ordinary context backfill accepts platform audit fields but still requires administrator authority", () => {
                var fake = Seed();
                var target = new Entity(Router.Item, Item) {
                    ["msftcsa_campaigntitle"] = "Synthetic", ["msftcsa_campaigninstructions"] = "Please respond",
                    ["msftcsa_campaignphase"] = Router.Active, ["modifiedon"] = DateTime.UtcNow,
                    ["modifiedby"] = new EntityReference("systemuser", Actor), ["modifiedonbehalfby"] = null
                };
                new TableWrites(fake, fake, Actor).Apply("Update", target);
                fake.IsAdmin = false;
                Denied(() => new TableWrites(fake, fake, Actor).Apply("Update", target));
            });
            Test("ordinary maker updates reject other owners and protected snapshot or audit fields", () => {
                foreach (string column in new[] { "ownerid", "msftcsa_resourceidentifier", "msftcsa_submittedby",
                    "msftcsa_campaigntitle", "msftcsa_iscurrent", "msftcsa_campaignphase" }) {
                    var fake = Seed(); fake.IsAdmin = false;
                    Denied(() => new TableWrites(fake, fake, Actor).Apply("Update",
                        new Entity(Router.Item, Item) { [column] = "forged" }));
                }
                var service = Seed(); service.Rows[Item]["ownerid"] = new EntityReference("systemuser", Guid.NewGuid());
                Denied(() => new TableWrites(service, service, Actor).Apply("Update", new Entity(Router.Item, Item) {
                    ["msftcsa_decision"] = new OptionSetValue(Router.Preparing)
                }));
            });
            Test("ordinary activation requires complete assignments with maker read and write", () => {
                var fake = Seed(false); fake.HasWrite = false;
                Denied(() => new TableWrites(fake, fake, Actor).Apply("Update", new Entity(Router.Campaign, Campaign) {
                    ["msftcsa_phase"] = new OptionSetValue(Router.Active)
                }));
                fake.HasWrite = true;
                new TableWrites(fake, fake, Actor).Apply("Update", new Entity(Router.Campaign, Campaign) {
                    ["msftcsa_phase"] = new OptionSetValue(Router.Active)
                });
                Assert(Equals(fake.Rows[Item]["msftcsa_campaignphase"], Router.Active));
            });
            Test("ordinary assignment creation derives ownership and only safe campaign context", () => {
                var fake = Seed(false);
                var row = FakeService.Clone(fake.Rows[Item]);
                row.Id = Guid.NewGuid();
                row.Attributes.Remove("msftcsa_assignmentkey");
                new TableWrites(fake, fake, Actor).Apply("Create", row);
                Assert(((EntityReference)row["ownerid"]).Id == Actor &&
                    Equals(row["msftcsa_campaigntitle"], "Synthetic") &&
                    Equals(row["msftcsa_campaigninstructions"], "Please respond") &&
                    Equals(row["msftcsa_campaignphase"], Router.Preparing) &&
                    !row.Contains("msftcsa_querytext") && !row.Contains("msftcsa_sourcescope"));
                fake.IsAdmin = false;
                Denied(() => new TableWrites(fake, fake, Actor).Apply("Create", row));
            });
            Test("legacy ancestry does not authorize an unmarked request", () => {
                var guard = new WriteGuard();
                Denied(() => guard.Execute(new Provider(Proxy.Context("ParentContext", null))));
                Denied(() => guard.Execute(new Provider(Proxy.Context("ParentContext", null,
                    "SharedVariables", new ParameterCollection { ["tag"] = WriteGuard.Marker }))));
                var fakeParent = Proxy.Context("MessageName", "Update", "ParentContext", null, "SharedVariables", new ParameterCollection { [WriteGuard.Marker] = true });
                Denied(() => guard.Execute(new Provider(Proxy.Context("ParentContext", fakeParent))));
                var parent = Proxy.Context("MessageName", "msftcsa_Attestation", "SharedVariables", new ParameterCollection { [WriteGuard.Marker] = true });
                guard.Execute(new Provider(Proxy.Context("ParentContext", parent)));
                parent = Proxy.Context("MessageName", "msftcsa_Attestation", "SharedVariables", new ParameterCollection());
                guard.Execute(new Provider(Proxy.Context("ParentContext", parent,
                    "SharedVariables", new ParameterCollection { ["tag"] = WriteGuard.Marker })));
            });
            Test("merged bulk envelopes leave validation to the standard per-record pipelines", () => {
                foreach (var message in new[] { "CreateMultiple", "UpdateMultiple" })
                    new WriteGuard().Execute(new Provider(Proxy.Context("MessageName", message,
                        "ParentContext", null, "SharedVariables", new ParameterCollection(),
                        "InputParameters", new ParameterCollection { ["Targets"] = new EntityCollection() })));
            });
            Test("internal service stamps all nested writes with documented read-only tag", () => {
                var fake = Seed();
                var marked = new MarkedService(fake);
                var id = marked.Create(new Entity(Router.Item) { ["msftcsa_name"] = "Synthetic" });
                marked.Update(new Entity(Router.Item, id) { ["msftcsa_name"] = "Updated" });
                var target = new Entity(Router.Item, id) { RowVersion = fake.Rows[id].RowVersion };
                target["msftcsa_name"] = "Conditional";
                marked.Execute(new UpdateRequest { Target = target, ConcurrencyBehavior = ConcurrencyBehavior.IfRowVersionMatches });
                Assert(fake.MutationTags.Count == 3 && fake.MutationTags.All(tag => tag == WriteGuard.Marker));
                Denied(() => marked.Delete(Router.Item, id));
            });
            Console.WriteLine(passed + " backend tests passed.");
            return 0;
        }
    }
}
