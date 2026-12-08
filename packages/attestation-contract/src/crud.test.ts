import { test } from "node:test";
import assert from "node:assert/strict";
import { createAttestationRowsClient } from "./crud.ts";
import type { AttestationRows } from "./crud.ts";
import type { CampaignSeed } from "./index.ts";

const userId = "11111111-1111-4111-8111-111111111111";
const objectId = "22222222-2222-4222-8222-222222222222";
const campaignId = "33333333-3333-4333-8333-333333333333";
const itemId = "44444444-4444-4444-8444-444444444444";
const current = () => ({
  msftcsa_attestationitemid: itemId, _msftcsa_campaign_value: campaignId,
  msftcsa_campaigntitle: "Example campaign", msftcsa_campaigninstructions: "Please review",
  msftcsa_campaignphase: 937670001, msftcsa_resourceidentifier: "example-app",
  msftcsa_resourcename: "Example app", msftcsa_resourcetype: "microsoft.powerapps/canvasapps",
  msftcsa_environmentkey: campaignId, msftcsa_environmentname: "Example environment",
  msftcsa_responsibleobjectkey: objectId, msftcsa_cycle: 1, msftcsa_iscurrent: true,
});
function fixture() {
  const row: Record<string, unknown> = current();
  const updates: Record<string, unknown>[] = [];
  const queries: string[] = [];
  const store: AttestationRows = {
    async list(table, options) {
      queries.push(options.filter ?? "");
      return { rows: table === "systemusers" ? [{
        systemuserid: userId, azureactivedirectoryobjectid: objectId, fullname: "Example maker",
        systemuserroles_association: [],
      }] : table === "teams" ? [] : [row] };
    },
    async get() { return { ...row }; },
    async update(_table, _id, changes) {
      updates.push(changes);
      Object.assign(row, changes, { msftcsa_submittedon: "2026-01-01T10:00:00Z", _msftcsa_submittedby_value: userId });
    },
    async create() { assert.fail("A response edit must update an existing row."); },
  };
  return { row, updates, queries, store, client: createAttestationRowsClient(store) };
}
test("normal updates can change an existing response without creating another assignment", async () => {
  const { client, updates } = fixture();
  const submission = {
    schemaVersion: 1 as const, requestId: campaignId, itemId, cycle: 1, choice: "keep" as const, comment: "Needed",
  };
  assert.equal((await client.submit(submission)).choice, "keep");
  assert.equal((await client.submit({ ...submission, requestId: userId, choice: "retire", comment: "No longer needed" })).choice, "retire");
  assert.equal(updates.length, 2);
  assert.deepEqual(Object.keys(updates[1]).sort(), ["msftcsa_comment", "msftcsa_decision", "msftcsa_submissionkey"]);
});
test("closed campaigns, historical cycles and other owners do not issue updates", async () => {
  for (const patch of [
    { msftcsa_campaignphase: 937670002 }, { msftcsa_iscurrent: false }, { msftcsa_responsibleobjectkey: userId },
  ]) {
    const { row, client, updates } = fixture();
    Object.assign(row, patch);
    await assert.rejects(() => client.submit({
      schemaVersion: 1, requestId: campaignId, itemId, cycle: 1, choice: "keep", comment: "",
    }), /Only your current assignments/);
    assert.equal(updates.length, 0);
  }
});
test("current-user filtering is server-bound and a campaign hint only narrows it", async () => {
  const { client, queries } = fixture();
  const rows = await client.mine(campaignId);
  assert.equal(rows.length, 1);
  assert.match(queries[0], /EqualUserId/);
  assert.match(queries[2], new RegExp(`_ownerid_value eq ${userId}`));
  assert.match(queries[2], new RegExp(`_msftcsa_campaign_value eq ${campaignId}`));
  await assert.rejects(() => client.mine("not-a-guid"), /valid record identity/);
});
test("team-inherited administration uses supported single-level role expansions", async () => {
  const { store, client } = fixture();
  const list = store.list;
  store.list = async (table, options) => {
    assert.ok(options.expand?.every((expand) => !expand.includes("$expand")));
    if (table !== "teams") return list(table, options);
    assert.equal(options.filter, `teammembership_association/any(member:member/systemuserid eq ${userId})`);
    assert.deepEqual(options.expand, ["teamroles_association($select=name)"]);
    return { rows: [{ teamid: campaignId, teamroles_association: [{ name: "Maker Attestation Administrator" }] }] };
  };
  assert.equal((await client.identity()).canAdminister, true);
});
test("a team-role lookup failure is surfaced instead of assuming maker access", async () => {
  const { store, client } = fixture();
  const list = store.list;
  store.list = async (table, options) => {
    if (table === "teams") throw new Error("Synthetic team lookup denied");
    return list(table, options);
  };
  await assert.rejects(() => client.identity(), /Synthetic team lookup denied/);
});
test("a repeated Dataverse continuation fails instead of producing partial success", async () => {
  const { store } = fixture();
  store.list = async () => ({ rows: [], nextPage: "repeated" });
  await assert.rejects(() => createAttestationRowsClient(store).campaigns(), /repeated a page/);
});
test("campaign creation retains its query and resumes a partial failure before activating", async () => {
  const writes: string[] = [];
  let campaign: Record<string, unknown> | undefined;
  let failAssignment = true;
  const assignments: Record<string, unknown>[] = [];
  const store: AttestationRows = {
    async list(table) { return { rows: table === "msftcsa_attestationcampaigns" ? campaign ? [campaign] : [] : assignments }; },
    async get() { assert.ok(campaign); return campaign; },
    async create(table, row) {
      writes.push(`create:${table}`);
      if (table === "msftcsa_attestationcampaigns") campaign = row;
      else {
        if (failAssignment) { failAssignment = false; throw new Error("Synthetic assignment failure"); }
        assignments.push({ ...current(), ...row, _msftcsa_campaign_value: campaignId });
      }
    },
    async update(_table, _id, changes) { writes.push("activate"); Object.assign(campaign!, changes); },
  };
  const seed: CampaignSeed = {
    schemaVersion: 1, requestId: campaignId, tenantId: userId, title: "Example campaign", instructions: "Please review",
    capturedAt: "2026-01-01T10:00:00.000Z", scope: { kind: "all" }, selection: "all-matching", inventoryComplete: true,
    resources: [{ id: "example-app", name: "Example app", type: "microsoft.powerapps/canvasapps",
      environmentId: campaignId, environmentName: "Example environment", ownerId: objectId }],
    query: { schemaVersion: 1, provider: "power-platform-query-resources", authoredDefinitionJson: '{"example": true}',
      boundClausesJson: '[{"$type":"Example"}]', initialOptions: { Top: 100, Skip: 0, SkipToken: "" }, kql: "Example" },
  };
  const client = createAttestationRowsClient(store);
  await assert.rejects(() => client.create(seed), /Synthetic assignment failure/);
  assert.deepEqual(await client.create(seed), { campaignId, phase: "active" });
  assert.deepEqual(writes, ["create:msftcsa_attestationcampaigns", "create:msftcsa_attestationitems",
    "create:msftcsa_attestationitems", "activate"]);
  assert.equal(campaign!.msftcsa_querydefinition, JSON.stringify(seed.query));
  assert.equal(assignments[0]["msftcsa_Campaign@odata.bind"], `/msftcsa_attestationcampaigns(${campaignId})`);
  assert.deepEqual(await client.create(seed), { campaignId, phase: "active" });
  assert.equal(writes.length, 4);
  await assert.rejects(() => client.create({ ...seed, title: "Different snapshot" }), /different campaign snapshot/);
});
