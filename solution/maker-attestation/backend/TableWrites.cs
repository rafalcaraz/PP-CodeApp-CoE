using System;
using System.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace MakerAttestation
{
    // Normal table pipelines enforce protected fields even when a caller does
    // not use either application.
    internal sealed class TableWrites
    {
        readonly IOrganizationService caller, system;
        readonly Guid actor;
        const string Campaign = Router.Campaign, Item = Router.Item;
        const int Preparing = Router.Preparing, Active = Router.Active, Closed = Router.Closed;
        // Dataverse injects these platform-managed fields into Update targets.
        static readonly string[] ModifiedFields = { "modifiedon", "modifiedby", "modifiedonbehalfby" };
        static readonly string[] Snapshot = {
            "msftcsa_resourceidentifier", "msftcsa_resourcetype", "msftcsa_resourcename",
            "msftcsa_environmentkey", "msftcsa_environmentname", "msftcsa_responsibleobjectkey"
        };
        internal TableWrites(IOrganizationService caller, IOrganizationService system, Guid actor)
        { this.caller = caller; this.system = system; this.actor = actor; }
        static int Option(Entity row, string name) { return row.GetAttributeValue<OptionSetValue>(name).Value; }
        static string Text(Entity row, string name) { return row.GetAttributeValue<string>(name) ?? ""; }
        static QueryExpression Query(string table, string column, object value)
        {
            var query = new QueryExpression(table) { ColumnSet = new ColumnSet(true) };
            query.Criteria.AddCondition(column, ConditionOperator.Equal, value);
            return query;
        }
        void Admin()
        {
            if (!new Router(caller, system, actor).CanAdminister())
                throw Contract.Error("Campaign administrator authority is required.");
        }
        void Only(Entity target, params string[] allowed)
        {
            var unexpected = target.Attributes.Keys.Except(ModifiedFields)
                .Except(allowed.Concat(new[] { target.LogicalName + "id" })).ToArray();
            if (unexpected.Length != 0)
                throw Contract.Error("This update contains protected assignment or campaign fields: " + string.Join(", ", unexpected));
        }
        internal void Apply(string message, Entity target)
        {
            if (message != "Create" && message != "Update")
                throw Contract.Error("Attestation records support normal Create and Update only.");
            if (target.LogicalName == Campaign)
            {
                Admin();
                if (message == "Create") CreateCampaign(target);
                else UpdateCampaign(target);
            }
            else if (target.LogicalName == Item)
            {
                if (message == "Create") { Admin(); CreateItem(target); }
                else UpdateItem(target);
            }
            else throw Contract.Error("Unsupported attestation table.");
        }
        void CreateCampaign(Entity row)
        {
            if (row.Contains("msftcsa_phase") && Option(row, "msftcsa_phase") != Preparing)
                throw Contract.Error("New campaigns must start Preparing.");
            bool query = Option(row, "msftcsa_populationmode") == Preparing + 1;
            var header = Contract.Map("schemaVersion", (decimal)row.GetAttributeValue<int>("msftcsa_schemaversion"),
                "requestId", Text(row, "msftcsa_requestkey"), "tenantId", Text(row, "msftcsa_tenantkey"),
                "title", Text(row, "msftcsa_name"), "instructions", Text(row, "msftcsa_instructions"),
                "scope", Json.Parse(Text(row, "msftcsa_sourcescope")));
            if (row.Contains("msftcsa_querydefinition") && row["msftcsa_querydefinition"] != null)
                header["query"] = Json.Parse(Text(row, "msftcsa_querydefinition"));
            if (query) header["populationMode"] = "query-request";
            else
            {
                if (Option(row, "msftcsa_populationmode") != Preparing) throw Contract.Error("Invalid population mode.");
                header["capturedAt"] = Text(row, "msftcsa_capturediso");
                header["selection"] = row.GetAttributeValue<bool>("msftcsa_selectedsubset") ? "selected" : "all-matching";
                header["inventoryComplete"] = true;
                if (row.GetAttributeValue<int>("msftcsa_expecteditems") < 1) throw Contract.Error("Expected assignments are required.");
            }
            Contract.Header(header, query);
            row["msftcsa_phase"] = new OptionSetValue(Preparing);
        }
        void UpdateCampaign(Entity target)
        {
            Only(target, "msftcsa_phase");
            var parent = caller.Retrieve(Campaign, target.Id, new ColumnSet(true));
            int previous = Option(parent, "msftcsa_phase"), next = Option(target, "msftcsa_phase");
            if (next != previous && next != Closed && !(previous == Preparing && next == Active))
                throw Contract.Error("This campaign phase change is not supported.");
            if (previous == Closed && next != Closed) throw Contract.Error("Closed campaigns cannot be reopened.");
            var query = Query(Item, "msftcsa_campaign", parent.Id);
            query.PageInfo = new PagingInfo { Count = 200, PageNumber = 1 };
            int count = 0;
            do
            {
                var page = caller.RetrieveMultiple(query);
                foreach (var row in page.Entities)
                {
                    if (next == Active)
                    {
                        if (row.GetAttributeValue<int>("msftcsa_cycle") != 1 || !row.GetAttributeValue<bool>("msftcsa_iscurrent") ||
                            row.Contains("msftcsa_decision")) throw Contract.Error("Invalid initial assignment.");
                        var access = (RetrievePrincipalAccessResponse)system.Execute(new RetrievePrincipalAccessRequest {
                            Principal = row.GetAttributeValue<EntityReference>("ownerid"), Target = row.ToEntityReference()
                        });
                        if ((access.AccessRights & (AccessRights.ReadAccess | AccessRights.WriteAccess)) !=
                            (AccessRights.ReadAccess | AccessRights.WriteAccess))
                            throw Contract.Error("The assigned maker needs item Read and Write before activation.");
                        count++;
                    }
                    if (next != previous)
                        caller.Update(new Entity(Item, row.Id) { ["msftcsa_campaignphase"] = next });
                }
                if (!page.MoreRecords) break;
                query.PageInfo.PageNumber++;
                query.PageInfo.PagingCookie = page.PagingCookie;
            } while (true);
            if (next == Active && (Option(parent, "msftcsa_populationmode") != Preparing ||
                count != parent.GetAttributeValue<int>("msftcsa_expecteditems") || count == 0))
                throw Contract.Error("Campaign assignments are incomplete.");
        }
        void CreateItem(Entity row)
        {
            if (new[] { "msftcsa_decision", "msftcsa_comment", "msftcsa_submissionkey", "msftcsa_submittedby", "msftcsa_submittedon" }
                .Any(field => row.Contains(field) && row[field] != null))
                throw Contract.Error("New assignments must start without a response.");
            var parentRef = row.GetAttributeValue<EntityReference>("msftcsa_campaign");
            if (parentRef == null || parentRef.LogicalName != Campaign) throw Contract.Error("Campaign is required.");
            var parent = caller.Retrieve(Campaign, parentRef.Id, new ColumnSet(true));
            int parentPhase = Option(parent, "msftcsa_phase"), cycle = row.GetAttributeValue<int>("msftcsa_cycle");
            var resource = Contract.Resource(Contract.Map("id", Text(row, Snapshot[0]), "type", Text(row, Snapshot[1]),
                "name", Text(row, Snapshot[2]), "environmentId", Text(row, Snapshot[3]),
                "environmentName", Text(row, Snapshot[4]), "ownerId", Text(row, Snapshot[5])));
            var resourceKeys = new[] { "id", "type", "name", "environmentId", "environmentName", "ownerId" };
            for (int index = 0; index < Snapshot.Length; index++) row[Snapshot[index]] = resource[resourceKeys[index]];
            var scope = (System.Collections.Generic.Dictionary<string, object>)Json.Parse(Text(parent, "msftcsa_sourcescope"));
            if (Equals(scope["kind"], "selected") &&
                !((System.Collections.Generic.List<object>)scope["environmentIds"]).Contains(resource["environmentId"]))
                throw Contract.Error("Resource is outside the campaign scope.");
            if ((cycle == 1 && parentPhase != Preparing) || (cycle > 1 && parentPhase != Active) || cycle < 1)
                throw Contract.Error("Assignments cannot be added in this campaign phase.");
            string key = Contract.Assignment(Text(parent, "msftcsa_tenantkey"), resource);
            var user = new Router(caller, system, actor).User((string)resource["ownerId"]);
            if (cycle > 1)
            {
                var previousQuery = Query(Item, "msftcsa_campaign", parent.Id);
                previousQuery.Criteria.AddCondition("msftcsa_assignmentkey", ConditionOperator.Equal, key);
                previousQuery.Criteria.AddCondition("msftcsa_cycle", ConditionOperator.Equal, cycle - 1);
                var previous = caller.RetrieveMultiple(previousQuery).Entities.SingleOrDefault();
                if (previous == null || !previous.GetAttributeValue<bool>("msftcsa_iscurrent") || !previous.Contains("msftcsa_decision") ||
                    Snapshot.Any(field => Text(previous, field) != Text(row, field)))
                    throw Contract.Error("Reopening requires the unchanged current assignment.");
                caller.Update(new Entity(Item, previous.Id) { ["msftcsa_iscurrent"] = false });
            }
            row["ownerid"] = user.ToEntityReference();
            row["msftcsa_assignmentkey"] = key;
            row["msftcsa_iscurrent"] = true;
            row["msftcsa_campaigntitle"] = Text(parent, "msftcsa_name");
            row["msftcsa_campaigninstructions"] = Text(parent, "msftcsa_instructions");
            row["msftcsa_campaignphase"] = parentPhase;
        }
        void UpdateItem(Entity target)
        {
            if (target.Attributes.Keys.Except(ModifiedFields).All(key => key == "msftcsa_campaignphase" || key == "msftcsa_campaigntitle" ||
                key == "msftcsa_campaigninstructions" || key == "msftcsa_iscurrent" || key == Item + "id"))
            {
                Admin();
                return;
            }
            Only(target, "msftcsa_decision", "msftcsa_comment", "msftcsa_submissionkey");
            var row = system.Retrieve(Item, target.Id, new ColumnSet(true));
            var owner = row.GetAttributeValue<EntityReference>("ownerid");
            var user = system.Retrieve("systemuser", actor, new ColumnSet("azureactivedirectoryobjectid", "isdisabled", "applicationid", "accessmode"));
            var mode = user.GetAttributeValue<OptionSetValue>("accessmode");
            if (owner == null || owner.LogicalName != "systemuser" || owner.Id != actor ||
                Text(row, "msftcsa_responsibleobjectkey") != user.GetAttributeValue<Guid>("azureactivedirectoryobjectid").ToString() ||
                user.GetAttributeValue<bool>("isdisabled") || user.GetAttributeValue<Guid?>("applicationid").HasValue ||
                mode == null || (mode.Value != 0 && mode.Value != 1))
                throw Contract.Error("Only the assigned maker can update a response.");
            var parent = system.Retrieve(Campaign, row.GetAttributeValue<EntityReference>("msftcsa_campaign").Id, new ColumnSet("msftcsa_phase"));
            if (!row.GetAttributeValue<bool>("msftcsa_iscurrent") || Option(parent, "msftcsa_phase") != Active)
                throw Contract.Error("Only current assignments in an open campaign accept responses.");
            int decision = Option(target, "msftcsa_decision");
            if (decision < Preparing || decision > Closed) throw Contract.Error("Invalid response choice.");
            target["msftcsa_comment"] = Contract.Text(Text(target, "msftcsa_comment"), 10000, true);
            target["msftcsa_submissionkey"] = Contract.GuidText(Text(target, "msftcsa_submissionkey"));
            target["msftcsa_submittedby"] = new EntityReference("systemuser", actor);
            target["msftcsa_submittedon"] = DateTime.UtcNow;
        }
    }
}
