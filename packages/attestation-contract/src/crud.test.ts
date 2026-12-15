import { test } from "node:test";
import assert from "node:assert/strict";
import { AttestationOwnerAccessError, attestationContinuation, createAttestationRowsClient, responseCounts } from "./crud.ts";
import type { AttestationRows } from "./crud.ts";
import type { CampaignSeed } from "./index.ts";
import { resolveAttestationResourceLink } from "./index.ts";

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
  _ownerid_value: userId,
  msftcsa_assignmentkey: "a".repeat(64),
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
        systemuserroles_association: [{ name: "Maker Attestation Administrator" }],
        isdisabled: false, accessmode: 0,
      }] : table === "teams" ? [] : [row] };
    },
    async get() { return { ...row }; },
    async update(_table, _id, changes) {
      updates.push(changes);
      Object.assign(row, changes);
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
  assert.equal(updates[1].msftcsa_retirementstate, null);
  assert.equal(updates[1].msftcsa_retirementobservation, null);
  assert.equal(updates[1].msftcsa_observedresponserevision, null);
  assert.notEqual(updates[0].msftcsa_responserevision, updates[1].msftcsa_responserevision);
  assert.ok(updates[1].msftcsa_submittedon);
  assert.equal(updates[1]["msftcsa_SubmittedBy@odata.bind"], undefined);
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
test("direct Dataverse answers without app-reported timestamps remain readable", async () => {
  const { row, client } = fixture();
  row.msftcsa_decision = 937670000;
  const saved = (await client.track(campaignId))[0];
  assert.equal(saved.choice, "keep");
  assert.equal(saved.submittedAt, null);
});
test("legacy and malformed persisted navigation never block reading or answering a review", async () => {
  for (const navigation of [undefined, null, "{broken", '{"schemaVersion":2}',
    '{"schemaVersion":1,"appModuleId":"invalid"}', '{"schemaVersion":1,"url":"https://evil.invalid"}']) {
    const { row, client } = fixture();
    row.msftcsa_resourcenavigation = navigation;
    const before = (await client.track(campaignId))[0];
    assert.equal(before.navigation, null);
    if (navigation != null) {
      assert.match(before.navigationIssue!, /invalid|unsupported/);
      assert.equal(resolveAttestationResourceLink(before).kind, "unavailable");
    } else assert.equal(before.navigationIssue, undefined);
    const saved = await client.submit({
      schemaVersion: 1, requestId: campaignId, itemId, cycle: 1, choice: "keep", comment: "Still needed",
    });
    assert.equal(saved.choice, "keep");
    assert.equal(saved.navigationIssue, before.navigationIssue);
    assert.equal(row.msftcsa_resourcenavigation, navigation);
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
    if (table === "systemusers") {
      const result = await list(table, options);
      return { rows: result.rows.map((row) => ({ ...row, systemuserroles_association: [] })) };
    }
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
    async list(table) { return { rows: table === "systemusers" ? [{ systemuserid: userId,
      azureactivedirectoryobjectid: objectId, fullname: "Example administrator", isdisabled: false, accessmode: 0,
      systemuserroles_association: [{ name: "Maker Attestation Administrator" }] }] : table === "teams" ? [] :
      table === "msftcsa_attestationcampaigns" ? campaign ? [campaign] : [] : assignments }; },
    async get(table, id) { if (table === "msftcsa_attestationitems") return assignments.find((row) => row.msftcsa_attestationitemid === id)!; assert.ok(campaign); return campaign; },
    async create(table, row) {
      writes.push(`create:${table}`);
      if (table === "msftcsa_attestationcampaigns") campaign = row;
      else {
        if (failAssignment) { failAssignment = false; throw new Error("Synthetic assignment failure"); }
        assignments.push({ ...current(), ...row, _msftcsa_campaign_value: campaignId });
      }
    },
    async update(table, id, changes) {
      writes.push(table === "msftcsa_attestationcampaigns" ? "activate" : "context");
      Object.assign(table === "msftcsa_attestationcampaigns" ? campaign! : assignments.find((row) => row.msftcsa_attestationitemid === id)!, changes);
    },
  };
  const seed: CampaignSeed = {
    schemaVersion: 1, requestId: campaignId, tenantId: userId, title: "Example campaign", instructions: "Please review",
    description: "Internal technical scope", targetDate: "2026-12-31",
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
    "create:msftcsa_attestationitems", "activate", "context"]);
  assert.equal(campaign!.msftcsa_querydefinition, JSON.stringify(seed.query));
  assert.equal(assignments[0]["msftcsa_Campaign@odata.bind"], `/msftcsa_attestationcampaigns(${campaignId})`);
  assert.deepEqual(await client.create(seed), { campaignId, phase: "active" });
  assert.equal(assignments[0]["ownerid@odata.bind"], `/systemusers(${userId})`);
  assert.equal(String(assignments[0].msftcsa_assignmentkey).length, 64);
  assert.equal(assignments[0].msftcsa_campaigntitle, seed.title);
  assert.equal(assignments[0].msftcsa_campaigninstructions, seed.instructions);
  assert.equal(assignments[0].msftcsa_campaigntargetdate, "2026-12-31");
  assert.equal(campaign!.msftcsa_targetdate, "2026-12-31");
  assert.equal(campaign!.msftcsa_description, "Internal technical scope");
  assert.equal(assignments[0].msftcsa_description, undefined);
  assert.equal(writes.length, 5);
  await assert.rejects(() => client.create({ ...seed, title: "Different snapshot" }), /different campaign snapshot/);
});

test("extracts the observed connector wrapper without decoding the opaque cookie recursively", () => {
  const table = "msftcsa_attestationitems";
  const filter = `_ownerid_value eq ${userId} and msftcsa_responsibleobjectkey eq '${objectId}'`;
  const cookie = '<cookie pagenumber="2" pagingcookie="a&amp;b%2526c+value=\'quoted\'" />';
  const inner = `api/data/v9.1/${table}?` + new URLSearchParams({ $filter: filter, $skiptoken: cookie });
  const wrapper = "https://example.region.azure-apihub.net/apim/commondataserviceforapps/synthetic-connection/nextLink?" +
    new URLSearchParams({ organization: "https://example.crm.dynamics.com", next: inner });
  assert.equal(attestationContinuation(wrapper, table, { filter }), cookie);
  assert.equal(attestationContinuation(`/api/data/v9.2/${table}?` + new URLSearchParams({ $skiptoken: cookie }), table, {}), cookie);
  for (const [link, expectedTable, options] of [
    [wrapper, "systemusers", { filter }],
    [wrapper, table, { filter: "different scope" }],
    [wrapper.replace("api%2Fdata", "https%3A%2F%2Fmalicious.invalid%2Fapi%2Fdata"), table, { filter }],
    [wrapper.replace(".azure-apihub.net", ".invalid"), table, { filter }],
    [`https://example.crm.dynamics.com/api/data/v9.2/${table}?$skiptoken=one&$skiptoken=two`, table, {}],
    [`https://example.crm.dynamics.com/api/data/v9.2/${table}?$skiptoken=`, table, {}],
  ] as const) assert.throws(() => attestationContinuation(link, expectedTable, options), /unsupported continuation/);
});

function multiCreationFixture() {
  const secondOwner = "55555555-5555-4555-8555-555555555555", secondUser = "66666666-6666-4666-8666-666666666666";
  const seed: CampaignSeed = {
    schemaVersion: 1, requestId: campaignId, tenantId: userId, title: "Several maker reviews", instructions: "Review these.",
    capturedAt: "2026-01-01T10:00:00.000Z", scope: { kind: "all" }, selection: "all-matching", inventoryComplete: true,
    resources: [objectId, secondOwner, objectId].map((ownerId, index) => ({
      id: `example-${index}`, name: `Example ${index}`, type: "microsoft.powerapps/canvasapps",
      environmentId: campaignId, environmentName: "Example environment", ownerId,
    })),
  };
  let campaign: Record<string, unknown> | undefined;
  const assignments: Record<string, unknown>[] = [], ownerReads: string[] = [], creates: string[] = [];
  let failAt = -1, failure: unknown;
  const store: AttestationRows = {
    async list(table, options) {
      if (table === "systemusers") {
        const ownerLookup = options.filter?.startsWith("azureactivedirectoryobjectid eq ");
        const owner = options.filter?.endsWith(secondOwner) ? secondOwner : objectId;
        if (ownerLookup) ownerReads.push(owner);
        return { rows: [{ systemuserid: owner === secondOwner ? secondUser : userId,
          azureactivedirectoryobjectid: owner, fullname: "Example maker", isdisabled: false, accessmode: 0,
          systemuserroles_association: [{ name: "Maker Attestation Administrator" }] }] };
      }
      return { rows: table === "teams" ? [] : table === "msftcsa_attestationcampaigns" ? campaign ? [campaign] : [] : assignments };
    },
    async get(table, id) {
      return table === "msftcsa_attestationcampaigns" ? campaign! : assignments.find((row) => row.msftcsa_attestationitemid === id)!;
    },
    async create(table, row) {
      if (table === "msftcsa_attestationcampaigns") { campaign = { ...row }; return; }
      if (assignments.length === failAt) { failAt = -1; throw failure; }
      creates.push(String(row.msftcsa_resourceidentifier));
      assignments.push({ ...current(), ...row, _msftcsa_campaign_value: campaignId });
    },
    async update(table, id, changes) {
      Object.assign(table === "msftcsa_attestationcampaigns" ? campaign! :
        assignments.find((row) => row.msftcsa_attestationitemid === id)!, changes);
    },
  };
  return { seed, assignments, ownerReads, creates, store, client: createAttestationRowsClient(store),
    fail(index: number, error: unknown) { failAt = index; failure = error; },
    parent: () => campaign, secondOwner, secondUser };
}
test("one request stages all resources across multiple makers before verifying the complete population", async () => {
  const data = multiCreationFixture(), progress: number[] = [];
  assert.deepEqual(await data.client.create(data.seed, (done) => progress.push(done)), { campaignId, phase: "active" });
  assert.equal(data.assignments.length, 3);
  assert.deepEqual(data.creates, ["example-0", "example-1", "example-2"]);
  assert.deepEqual(data.ownerReads, [objectId, data.secondOwner]);
  assert.deepEqual(progress, [1, 2, 3]);
  assert.ok(data.assignments.every((row) => row.msftcsa_campaignphase === 937670001));
});
test("a multi-maker partial staging failure resumes the same request without duplicating earlier rows", async () => {
  const data = multiCreationFixture();
  data.fail(1, new Error("Synthetic second assignment failure"));
  await assert.rejects(() => data.client.create(data.seed), /second assignment failure/);
  assert.equal(data.parent()!.msftcsa_phase, 937670000);
  assert.equal(data.assignments.length, 1);
  assert.deepEqual(await data.client.create(JSON.parse(JSON.stringify(data.seed)), undefined, { resumeOnly: true }),
    { campaignId, phase: "active" });
  assert.equal(data.parent()!.msftcsa_attestationcampaignid, campaignId);
  assert.deepEqual(data.creates, ["example-0", "example-1", "example-2"]);
});
test("navigation survives capture/readback and preparing or active retries reject a changed snapshot", async () => {
  const data = multiCreationFixture();
  const navigation = { schemaVersion: 1 as const, appModuleId: objectId, logicalName: "new_Example" };
  data.seed.resources[0].navigation = navigation;
  data.fail(1, new Error("Synthetic staging interruption"));
  await assert.rejects(() => data.client.create(data.seed), /staging interruption/);
  const key = data.assignments[0].msftcsa_assignmentkey;
  assert.equal(data.assignments[0].msftcsa_resourcenavigation, JSON.stringify(navigation));
  assert.deepEqual((await data.client.track(campaignId))[0].navigation, navigation);
  const changed = structuredClone(data.seed);
  changed.resources[0].navigation!.logicalName = "new_Different";
  await assert.rejects(() => data.client.create(changed, undefined, { resumeOnly: true }), /different resource snapshot/);
  assert.equal(data.assignments.length, 1);
  await data.client.create(JSON.parse(JSON.stringify(data.seed)), undefined, { resumeOnly: true });
  assert.equal(data.assignments[0].msftcsa_assignmentkey, key);
  await assert.rejects(() => data.client.create(changed), /different resource snapshot/);
  assert.equal(data.assignments.length, 3);
});
test("creation verifies navigation readback before activating the population", async () => {
  const data = multiCreationFixture(), create = data.store.create;
  data.seed.resources[0].navigation = { schemaVersion: 1, subType: "microsoftApp" };
  data.store.create = async (table, row) => {
    await create(table, row);
    if (table === "msftcsa_attestationitems") data.assignments.at(-1)!.msftcsa_resourcenavigation = null;
  };
  await assert.rejects(() => data.client.create(data.seed), /assignments are incomplete/);
  assert.equal(data.parent()!.msftcsa_phase, 937670000);
});
test("successor cycles copy navigation verbatim, including malformed legacy metadata, and retries verify it", async () => {
  for (const raw of [JSON.stringify({ schemaVersion: 1, subType: "appBuilderApp" }), "{broken"]) {
    const data = multiCreationFixture();
    data.seed.resources = [data.seed.resources[0]];
    await data.client.create(data.seed);
    const original = data.assignments[0];
    original.msftcsa_resourcenavigation = raw;
    original.msftcsa_decision = 937670000;
    const originalId = String(original.msftcsa_attestationitemid);
    const receipt = await data.client.reopen(originalId);
    const successor = data.assignments[1];
    assert.equal(successor.msftcsa_resourcenavigation, raw);
    assert.equal(successor.msftcsa_assignmentkey, original.msftcsa_assignmentkey);
    assert.deepEqual(await data.client.reopen(originalId), receipt);
    successor.msftcsa_resourcenavigation = null;
    await assert.rejects(() => data.client.reopen(originalId), /different resource navigation/);
    assert.equal(data.assignments.length, 2);
  }
});
test("captured recovery never creates a missing parent or writes into an already active campaign", async () => {
  const data = multiCreationFixture();
  await assert.rejects(() => data.client.create(data.seed, undefined, { resumeOnly: true }), /no longer exists/);
  assert.equal(data.parent(), undefined); assert.equal(data.assignments.length, 0);
  await data.client.create(data.seed);
  const before = JSON.stringify(data.assignments);
  await assert.rejects(() => data.client.create(data.seed, undefined, { resumeOnly: true }), /remain Preparing/);
  assert.equal(JSON.stringify(data.assignments), before);
});
test("all distinct owners need an enabled Dataverse user before a new preparing header is created", async () => {
  const data = multiCreationFixture(), list = data.store.list;
  data.store.list = async (table, options) => {
    const result = await list(table, options);
    return table === "systemusers" && options.filter?.endsWith(data.secondOwner) ?
      { rows: result.rows.map((row) => ({ ...row, isdisabled: true })) } : result;
  };
  await assert.rejects(() => data.client.create(data.seed), /enabled interactive Dataverse user/);
  assert.equal(data.parent(), undefined);
  assert.equal(data.assignments.length, 0);
});
test("native owner privilege failures retain actionable owner/request/progress without pretending permission was granted", async () => {
  const data = multiCreationFixture();
  const details = JSON.stringify({ error: { code: "0x80042f09", message: "Read Privilege Check For Owner failed." } });
  data.fail(1, new Error(details));
  await assert.rejects(() => data.client.create(data.seed), (error) => {
    assert.ok(error instanceof AttestationOwnerAccessError);
    assert.equal(error.ownerObjectId, data.secondOwner);
    assert.equal(error.ownerUserId, data.secondUser);
    assert.equal(error.campaignId, campaignId);
    assert.equal(error.acknowledged, 1); assert.equal(error.total, 3);
    assert.equal(error.technicalDetails, details);
    assert.ok(!error.message.includes(details));
    return true;
  });
  assert.equal(data.parent()!.msftcsa_phase, 937670000);
  assert.equal(data.assignments.length, 1);
});

test("drains 200/200/143 rows without changing the table/filter scope", async () => {
  const { store } = fixture();
  const calls: string[] = [];
  store.list = async (table, options) => {
    assert.equal(table, "msftcsa_attestationitems");
    calls.push(options.filter!);
    const offset = Number(options.page ?? 0), count = Math.min(200, 543 - offset);
    return { rows: Array.from({ length: count }, (_, index) => ({ ...current(),
      msftcsa_attestationitemid: `00000000-0000-4000-8000-${String(offset + index).padStart(12, "0")}` })),
    nextPage: offset + count < 543 ? String(offset + count) : undefined };
  };
  assert.equal((await createAttestationRowsClient(store).track(campaignId)).length, 543);
  assert.equal(new Set(calls).size, 1);
  store.list = async () => ({ rows: [current(), current()] });
  await assert.rejects(() => createAttestationRowsClient(store).track(campaignId), /repeated a row/);
});

test("typed server aggregates count pending and Not mine distinctly and reject partial/repeated groups", async () => {
  const { store } = fixture();
  const base = { _msftcsa_campaign_value: campaignId, msftcsa_responsibleobjectkey: objectId,
    msftcsa_environmentkey: userId, msftcsa_environmentname: "Example", msftcsa_resourcetype: "microsoft.copilotstudio/agents" };
  store.list = async (_table, options) => {
    assert.match(options.apply!, /filter\(msftcsa_iscurrent eq true and _msftcsa_campaign_value eq/);
    return { rows: [{ ...base, msftcsa_decision: null, assigned: 3, lastResponse: null },
      { ...base, msftcsa_decision: 937670002, assigned: 2, lastResponse: "2026-01-01T00:00:00Z" }] };
  };
  const client = createAttestationRowsClient(store), groups = await client.groups(campaignId);
  assert.deepEqual(responseCounts(groups), { assigned: 5, answered: 2, keep: 0, retire: 0, notMine: 2, pending: 3, lastResponse: "2026-01-01T00:00:00Z",
    retirement: { notChecked: 0, stillPresent: 0, notFound: 0, unable: 0 } });
  store.list = async () => ({ rows: [{ ...base, assigned: "543" }] });
  await assert.rejects(() => client.groups(campaignId), /invalid aggregate/);
  store.list = async () => ({ rows: [{ ...base, assigned: 543 }], nextPage: "repeat" });
  await assert.rejects(() => client.groups(campaignId), /repeated an aggregate/);
  store.list = async () => { throw new Error("AggregateQueryRecordLimit exceeded"); };
  await assert.rejects(() => client.groups(campaignId), /AggregateQueryRecordLimit/);
});

test("deletion requires fresh unchanged all-cycle impact and verifies both parent and children", async () => {
  const { store, row } = fixture();
  let removed = false, deletions = 0;
  const originalList = store.list;
  store.get = async () => ({ msftcsa_name: "Exact name" });
  store.list = async (table, options) => table === "systemusers" || table === "teams" ? originalList(table, options) :
    ({ rows: table === "msftcsa_attestationitems" ? removed ? [] : [row] : [] });
  store.delete = async (table, recordId) => {
    assert.equal(table, "msftcsa_attestationcampaigns"); assert.equal(recordId, campaignId);
    removed = true; deletions++;
  };
  const client = createAttestationRowsClient(store), impact = await client.deleteImpact(campaignId);
  assert.equal(impact.assignments, 1);
  await assert.rejects(() => client.deleteCampaign(campaignId, "Wrong", impact.fingerprint), /identity changed/);
  row.msftcsa_submissionkey = userId;
  await assert.rejects(() => client.deleteCampaign(campaignId, "Exact name", impact.fingerprint), /responses changed/);
  assert.equal(deletions, 0);
  await client.deleteCampaign(campaignId, "Exact name", (await client.deleteImpact(campaignId)).fingerprint);
  assert.equal(deletions, 1);
  removed = false; store.delete = async () => { deletions++; };
  const pendingImpact = await client.deleteImpact(campaignId);
  await assert.rejects(() => client.deleteCampaign(campaignId, "Exact name", pendingImpact.fingerprint), /pending or could not be verified/);
});
test("a response edit or new cycle cannot inherit a fresh-looking retirement observation", async () => {
  const { store, row } = fixture();
  Object.assign(row, { msftcsa_decision: 937670001, msftcsa_submissionkey: userId, msftcsa_submittedon: "2026-01-01T00:00:00Z" });
  const client = createAttestationRowsClient(store), before = (await client.track(campaignId))[0];
  store.update = async (_table, _id, changes) => {
    row.msftcsa_retirementobservation = JSON.stringify({ ...JSON.parse(String(changes.msftcsa_retirementobservation)),
      observedAt: "2026-01-02T00:00:00Z", actorId: userId });
    row.msftcsa_submissionkey = objectId;
  };
  await assert.rejects(() => client.recordObservation(before, { state: "not-found", source: "power-platform-inventory", reason: "complete-inventory" }), /response changed/);
  const { currentRetirementObservation } = await import("./index.ts");
  const changed = (await client.track(campaignId))[0];
  assert.equal(currentRetirementObservation(changed), null);
  assert.equal(currentRetirementObservation({ ...changed, responseKey: userId, cycle: 2 }), null);
  assert.equal(currentRetirementObservation({ ...changed, responseKey: userId, isCurrent: false }), null);
  assert.equal(currentRetirementObservation({ ...changed, responseKey: userId, choice: "keep" }), null);
  row.msftcsa_submissionkey = userId;
  row.msftcsa_responserevision = campaignId;
  assert.equal(currentRetirementObservation((await client.track(campaignId))[0]), null);
  assert.equal(currentRetirementObservation({ ...changed, responseKey: userId, responseRevision: userId })?.state, "not-found");
});

test("accepted scoped aggregate shape omits both nullable properties and the campaign lookup", async () => {
  const { store } = fixture();
  store.list = async (_table, options) => {
    assert.ok(!options.apply!.includes("groupby((_msftcsa_campaign_value"));
    return { rows: [{ msftcsa_responsibleobjectkey: objectId, msftcsa_environmentkey: userId,
      msftcsa_environmentname: "Example", msftcsa_resourcetype: "microsoft.copilotstudio/agents", assigned: 543 }] };
  };
  const groups = await createAttestationRowsClient(store).groups(campaignId);
  assert.equal(groups[0].campaignId, campaignId);
  assert.equal(groups[0].choice, null); assert.equal(groups[0].lastResponse, null);
  assert.equal(responseCounts(groups).pending, 543);
});
test("Retire-only grouped outcomes include legacy null and server outcome filters remain campaign scoped", async () => {
  const { store } = fixture();
  const base = { msftcsa_responsibleobjectkey: objectId, msftcsa_environmentkey: userId,
    msftcsa_environmentname: "Example", msftcsa_resourcetype: "microsoft.copilotstudio/agents" };
  store.list = async (_table, options) => {
    if (options.apply) return { rows: options.apply.includes("msftcsa_retirementstate ne null") ? [
      { ...base, msftcsa_decision: 937670001, msftcsa_retirementstate: "still-present", assigned: 2 },
      { ...base, msftcsa_decision: 937670001, msftcsa_retirementstate: "not-found", assigned: 1 },
      { ...base, msftcsa_decision: 937670001, msftcsa_retirementstate: "unable", assigned: 4 },
    ] : [
      { ...base, msftcsa_decision: 937670001, assigned: 10 },
      { ...base, msftcsa_decision: 937670000, assigned: 100 },
    ] };
    assert.match(options.filter!, /msftcsa_decision eq 937670001/);
    assert.match(options.filter!, /msftcsa_retirementstate eq null/);
    assert.match(options.filter!, new RegExp(campaignId));
    return { rows: [] };
  };
  const client = createAttestationRowsClient(store);
  assert.deepEqual(responseCounts(await client.groups(campaignId)).retirement,
    { notChecked: 3, stillPresent: 2, notFound: 1, unable: 4 });
  await client.itemPage(campaignId, false, undefined, { choice: "retire", retirementState: "not-checked" });
  await assert.rejects(() => client.itemPage(campaignId, false, undefined, { choice: "keep", retirementState: "not-checked" }), /require the Retire/);
});
test("many makers across five environments retain exact response and retirement denominators over aggregate pages", async () => {
  const { store } = fixture();
  const groups = Array.from({ length: 20 }, (_, maker) => Array.from({ length: 5 }, (_, environment) =>
    Array.from({ length: 4 }, (_, response) => ({
      msftcsa_responsibleobjectkey: `00000000-0000-4000-8000-${String(maker).padStart(12, "0")}`,
      msftcsa_environmentkey: `10000000-0000-4000-8000-${String(environment).padStart(12, "0")}`,
      msftcsa_environmentname: `Synthetic environment ${environment}`,
      msftcsa_resourcetype: environment % 2 ? "microsoft.powerapps/canvasapps" : "microsoft.copilotstudio/agents",
      msftcsa_decision: response === 3 ? null : 937670000 + response,
      assigned: [2, 3, 1, 4][response], lastResponse: response === 3 ? null : "2026-01-01T00:00:00Z",
      msftcsa_retirementstate: response === 1 ? ["still-present", "not-found", "unable", null, "still-present"][environment] : null,
    })))).flat(2);
  store.list = async (_table, options) => {
    if (options.apply!.includes("msftcsa_retirementstate ne null")) {
      return { rows: groups.filter((row) => row.msftcsa_decision === 937670001 && row.msftcsa_retirementstate) };
    }
    return options.page ? { rows: groups.slice(200) } : { rows: groups.slice(0, 200), nextPage: "aggregate-page-two" };
  };
  const result = await createAttestationRowsClient(store).groups(campaignId), counts = responseCounts(result);
  assert.equal(new Set(result.map((g) => g.ownerId)).size, 20);
  assert.equal(new Set(result.map((g) => g.environmentId)).size, 5);
  assert.equal(counts.assigned, 1000); assert.equal(counts.answered, 600);
  assert.equal(counts.pending, 400); assert.equal(counts.retire, 300);
  assert.deepEqual(counts.retirement, { stillPresent: 120, notFound: 60, unable: 60, notChecked: 60 });
});
test("assignment pages reject duplicates, historical leakage and mismatched response scope before a batch action", async () => {
  const { store, row } = fixture(), client = createAttestationRowsClient(store);
  store.list = async () => ({ rows: [row, row] });
  await assert.rejects(() => client.itemPage(campaignId), /repeated an assignment/);
  store.list = async () => ({ rows: [row] });
  await assert.rejects(() => client.itemPage(campaignId, true), /outside the requested campaign/);
  await assert.rejects(() => client.itemPage(campaignId, false, undefined, { choice: "retire" }), /outside the requested campaign/);
});
test("observation readback confirms this exact outcome and original response revision, not another valid observation", async () => {
  const { store, row } = fixture();
  Object.assign(row, { msftcsa_decision: 937670001, msftcsa_submissionkey: userId,
    msftcsa_responserevision: userId, msftcsa_submittedon: "2026-01-01T00:00:00Z" });
  const previous = { state: "still-present", source: "power-platform-inventory", reason: "complete-inventory",
    responseKey: userId, responseRevision: userId, cycle: 1, actorId: userId, observedAt: "2026-01-01T10:00:00Z" };
  row.msftcsa_retirementobservation = JSON.stringify(previous);
  const client = createAttestationRowsClient(store), before = (await client.track(campaignId))[0];
  store.update = async () => {};
  const requested = { state: "not-found", source: "power-platform-inventory", reason: "complete-inventory" } as const;
  await assert.rejects(() => client.recordObservation(before, requested), /did not confirm the requested retirement/);
  row.msftcsa_responserevision = campaignId;
  row.msftcsa_retirementobservation = JSON.stringify({ ...previous, ...requested, responseRevision: campaignId });
  await assert.rejects(() => client.recordObservation(before, requested), /response changed/);
});
test("reopen and close use only ordinary row writes without server-side context or cycle mutation", async () => {
  const { store, row } = fixture(), list = store.list;
  Object.assign(row, { msftcsa_decision: 937670000, msftcsa_submittedon: "2026-01-01T00:00:00Z",
    msftcsa_submissionkey: userId });
  const rows = new Map([[itemId, row]]);
  const parent: Record<string, unknown> = { msftcsa_phase: 937670001, msftcsa_targetdate: "2026-12-31T00:00:00Z" };
  let failArchive = true, creations = 0;
  store.list = async (table, options) => table === "msftcsa_attestationitems" ? { rows: [...rows.values()] } : list(table, options);
  store.get = async (table, id) => table === "msftcsa_attestationcampaigns" ? parent : { ...rows.get(id)! };
  store.create = async (table, value) => {
    assert.equal(table, "msftcsa_attestationitems"); creations++;
    rows.set(String(value.msftcsa_attestationitemid), { ...value, _msftcsa_campaign_value: campaignId, _ownerid_value: userId });
  };
  store.update = async (table, id, changes) => {
    if (changes.msftcsa_iscurrent === false && failArchive) { failArchive = false; throw new Error("Synthetic archive interruption"); }
    Object.assign(table === "msftcsa_attestationcampaigns" ? parent : rows.get(id)!, changes);
  };
  const client = createAttestationRowsClient(store);
  await assert.rejects(() => client.reopen(itemId), /archive interruption/);
  const receipt = await client.reopen(itemId);
  assert.equal(creations, 1); assert.equal(receipt.cycle, 2);
  assert.equal(row.msftcsa_iscurrent, false);
  const next = rows.get(receipt.itemId)!;
  assert.equal(next.msftcsa_campaigntitle, "Example campaign");
  assert.equal(next.msftcsa_campaigninstructions, "Please review");
  assert.equal(next.msftcsa_campaigntargetdate, "2026-12-31");
  assert.equal(next["ownerid@odata.bind"], `/systemusers(${userId})`);
  assert.equal(next.msftcsa_decision, undefined);
  await client.close(campaignId);
  assert.equal(parent.msftcsa_phase, 937670002);
  assert.ok([...rows.values()].every((value) => value.msftcsa_campaignphase === 937670002));
  await assert.rejects(() => client.submit({ schemaVersion: 1, requestId: campaignId,
    itemId: receipt.itemId, cycle: 2, choice: "keep", comment: "" }), /Only your current assignments/);
});
test("observation saves are plain app-managed updates and stale aggregate receipts fail explicitly", async () => {
  const { store, row, updates, client } = fixture();
  Object.assign(row, { msftcsa_decision: 937670001, msftcsa_submissionkey: userId,
    msftcsa_responserevision: objectId, msftcsa_submittedon: "2026-01-01T00:00:00Z" });
  const before = (await client.track(campaignId))[0];
  const saved = await client.recordObservation(before, { state: "still-present", source: "power-platform-inventory", reason: "complete-inventory" });
  assert.equal(saved.retirementObservation?.actorId, userId);
  assert.equal(saved.retirementObservation?.responseRevision, objectId);
  assert.equal(updates[0].msftcsa_observedresponserevision, objectId);
  assert.equal(updates[0].msftcsa_retirementstate, "still-present");
  assert.equal(updates[0].msftcsa_decision, undefined);
  store.list = async (_table, options) => ({ rows: [{ msftcsa_responsibleobjectkey: objectId,
    msftcsa_environmentkey: userId, msftcsa_environmentname: "Example", msftcsa_resourcetype: "microsoft.copilotstudio/agents",
    msftcsa_decision: 937670001, assigned: options.apply!.includes("msftcsa_retirementstate ne null") ? 2 : 1,
    ...(options.apply!.includes("msftcsa_retirementstate ne null") ? { msftcsa_retirementstate: "still-present" } : {}) }] });
  await assert.rejects(() => client.groups(campaignId), /Responses changed while counts/);
});

async function bulkFixture(count: number) {
  const { store } = fixture(), originalList = store.list;
  const rows = new Map(Array.from({ length: count }, (_, index) => {
    const key = `60000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    return [key, { ...current(), msftcsa_attestationitemid: key, msftcsa_resourceidentifier: `resource-${index}`,
      msftcsa_comment: `Existing comment ${index}`, "@odata.etag": 'W/"1"' }] as const;
  }));
  const stats = { itemReads: 0, identityReads: 0 };
  const batches: { id: string; changes: Record<string, unknown>; etag: string }[][] = [];
  store.list = async (table, options) => {
    if (table === "msftcsa_attestationitems") {
      stats.itemReads++;
      return { rows: [...rows.values()].filter((row) =>
        (!options.filter?.includes("msftcsa_attestationitemid eq") || options.filter.includes(row.msftcsa_attestationitemid)) &&
        row._ownerid_value === userId) };
    }
    const response = await originalList(table, options);
    if (table === "systemusers") {
      stats.identityReads++;
      return { rows: response.rows.map((row) => ({ ...row, systemuserroles_association: [] })) };
    }
    return response;
  };
  store.get = async () => { assert.fail("Bulk responses must not fetch each review individually."); };
  store.update = async () => { assert.fail("Bulk responses must not send individual updates."); };
  store.updateBatch = async (table, updates) => {
    assert.equal(table, "msftcsa_attestationitems");
    batches.push(updates);
    for (const update of updates) {
      const row = rows.get(update.id)!;
      assert.equal(update.etag, row["@odata.etag"]);
      Object.assign(row, update.changes, { "@odata.etag": 'W/"2"' });
    }
  };
  const client = createAttestationRowsClient(store);
  const entries = (await client.track(campaignId)).map((before, index) => ({
    before, submission: { schemaVersion: 1 as const, itemId: before.itemId, cycle: before.cycle,
      requestId: `70000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      choice: "keep" as const, comment: before.comment },
  }));
  stats.itemReads = 0; stats.identityReads = 0;
  return { client, store, rows, entries, batches, stats };
}

test("103 selected reviews use three native batches and six grouped reads, not 103 individual updates", async () => {
  const f = await bulkFixture(103);
  const result = await f.client.submitMany(f.entries);
  assert.equal(result.saved.length, 103);
  assert.deepEqual(result.failed, []); assert.deepEqual(result.notSent, []);
  assert.deepEqual(f.batches.map((batch) => batch.length), [50, 50, 3]);
  assert.equal(f.stats.itemReads, 6); assert.equal(f.stats.identityReads, 1);
  for (const [index, saved] of result.saved.entries()) {
    assert.equal(saved.comment, `Existing comment ${index}`);
    assert.equal(saved.choice, "keep");
    assert.equal(saved.responseKey, f.entries[index].submission.requestId);
    assert.equal(saved.responseRevision, f.entries[index].submission.requestId);
  }
  assert.ok(f.batches.every((batch) => batch.every((update) =>
    update.changes.msftcsa_retirementstate === null && update.changes.msftcsa_retirementobservation === null &&
    update.changes["msftcsa_SubmittedBy@odata.bind"] === undefined)));
});

test("bulk preflight excludes changed, foreign-owned, historical and closed reviews without overwriting them", async () => {
  for (const patch of [
    { msftcsa_iscurrent: false }, { msftcsa_campaignphase: 937670002 },
    { _ownerid_value: objectId }, { msftcsa_comment: "Changed elsewhere" },
    { msftcsa_resourceidentifier: "Different resource" },
  ]) {
    const f = await bulkFixture(2), [first] = f.rows.values();
    Object.assign(first, patch);
    const result = await f.client.submitMany(f.entries);
    assert.equal(result.saved.length, 1);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].itemId, f.entries[0].before.itemId);
    assert.equal(f.batches[0].length, 1);
  }
});

test("a missing row version fails explicitly instead of falling back to an unconditional update", async () => {
  const f = await bulkFixture(1);
  const [row] = f.rows.values();
  Object.assign(row, { "@odata.etag": undefined });
  const result = await f.client.submitMany(f.entries);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0].error, /row version/);
  assert.equal(f.batches.length, 0);
});

test("batch rollback/failure reports only verified saves and a retry skips already successful reviews", async () => {
  const f = await bulkFixture(51), send = f.store.updateBatch!;
  let reject = true;
  f.store.updateBatch = async (table, updates) => {
    if (updates.length === 1 && reject) { reject = false; throw new Error("Synthetic changeset HTTP 412"); }
    await send(table, updates);
  };
  const first = await f.client.submitMany(f.entries);
  assert.equal(first.saved.length, 50);
  assert.equal(first.failed.length, 1);
  assert.match(first.failed[0].error, /HTTP 412/);
  const second = await f.client.submitMany(f.entries);
  assert.equal(second.saved.length, 51);
  assert.equal(second.failed.length, 0);
  assert.deepEqual(f.batches.map((batch) => batch.length), [50, 1]);
});

test("a successful but unreadable batch receipt is reconciled on the same frozen retry without resubmitting", async () => {
  const f = await bulkFixture(2), send = f.store.updateBatch!, list = f.store.list;
  let unreadable = false;
  f.store.updateBatch = async (table, updates) => {
    await send(table, updates); unreadable = true; throw new Error("Synthetic response lost");
  };
  f.store.list = async (table, options) => {
    if (table === "msftcsa_attestationitems" && unreadable) throw new Error("Synthetic readback unavailable");
    return list(table, options);
  };
  const first = await f.client.submitMany(f.entries);
  assert.equal(first.saved.length, 0);
  assert.equal(first.failed.length, 2);
  assert.match(first.failed[0].error, /same attempt/);
  unreadable = false;
  const second = await f.client.submitMany(f.entries);
  assert.equal(second.saved.length, 2);
  assert.equal(f.batches.length, 1);
});

test("cancellation confirms the in-flight batch and sends no later batches", async () => {
  const f = await bulkFixture(103), send = f.store.updateBatch!, controller = new AbortController();
  f.store.updateBatch = async (table, updates) => { await send(table, updates); controller.abort(); };
  const result = await f.client.submitMany(f.entries, { signal: controller.signal });
  assert.equal(result.saved.length, 50);
  assert.equal(result.notSent.length, 53);
  assert.equal(result.cancelled, true);
  assert.equal(f.batches.length, 1);
});

test("late target dates do not block responses; duplicate selections and unsupported transports do", async () => {
  const f = await bulkFixture(1);
  f.entries[0].before.targetDate = "2000-01-01";
  assert.equal((await f.client.submitMany(f.entries)).saved.length, 1);
  await assert.rejects(() => f.client.submitMany([f.entries[0], f.entries[0]]), /more than once/);
  delete f.store.updateBatch;
  await assert.rejects(() => createAttestationRowsClient(f.store).submitMany(f.entries), /No individual updates/);
});

test("a maker schema check reads only their Item table, never the administrator-only Campaign table", async () => {
  const { store, client } = fixture();
  const calls: string[] = [];
  store.list = async (table, options) => {
    calls.push(table); assert.equal(options.top, 1);
    assert.ok(options.select?.includes("msftcsa_campaigntargetdate"));
    assert.ok(options.select?.includes("msftcsa_resourcenavigation"));
    return { rows: [] };
  };
  await client.checkSchema(false);
  assert.deepEqual(calls, ["msftcsa_attestationitems"]);
});
test("a missing navigation column gives an actionable additive-backend upgrade error before creation", async () => {
  const data = multiCreationFixture();
  data.store.list = async (_table, options) => {
    if (options.select?.includes("msftcsa_resourcenavigation")) throw new Error("Could not find property msftcsa_resourcenavigation");
    return { rows: [] };
  };
  await assert.rejects(() => data.client.create(data.seed), /Install the matching MakerAttestation additive schema.*msftcsa_resourcenavigation/);
  assert.equal(data.parent(), undefined);
  assert.equal(data.assignments.length, 0);
});

test("notification requests use one Campaign update, preserve phase/query and capture only maker-facing context", async () => {
  const { row, client, store, updates } = fixture();
  Object.assign(row, { msftcsa_phase: 937670001, msftcsa_name: "Example campaign",
    msftcsa_instructions: "Why makers should review", msftcsa_description: "Private administrative context",
    msftcsa_querydefinition: "PRIVATE QUERY ARCHIVE", msftcsa_querytext: "PRIVATE QUERY TEXT",
    msftcsa_targetdate: "2026-12-01T00:00:00Z" });
  const list = store.list;
  store.list = async (table, options) => {
    if (table === "msftcsa_attestationitems") {
      assert.equal(options.filter, `_msftcsa_campaign_value eq ${campaignId} and msftcsa_iscurrent eq true`);
      assert.deepEqual(options.select, ["msftcsa_attestationitemid", "msftcsa_responsibleobjectkey"]);
    }
    return list(table, options);
  };
  const input = { campaignId, requestId: itemId,
    recipients: [{ objectId, displayName: "Example maker", email: "maker@example.invalid" }], makerLink: null };
  const receipt = await client.requestMakerNotification(input);
  assert.equal(receipt.status, "requested");
  assert.ok(receipt.requestedAt);
  assert.equal(updates.length, 1);
  assert.deepEqual(Object.keys(updates[0]).sort(), ["msftcsa_notificationstatus", "msftcsa_notificationrequestkey",
    "msftcsa_notificationrequestedon", "msftcsa_notificationrecipients"].sort());
  assert.equal(receipt.snapshot?.makerMessage, "Why makers should review");
  assert.equal(receipt.snapshot?.targetDate, "2026-12-01");
  assert.ok(!JSON.stringify(receipt).includes("PRIVATE"));
  assert.ok(!JSON.stringify(receipt).includes("Private administrative"));
  assert.equal(row.msftcsa_phase, 937670001);
  assert.equal(row.msftcsa_querydefinition, "PRIVATE QUERY ARCHIVE");
  row.msftcsa_notificationstatus = "handled";
  assert.equal((await client.requestMakerNotification(input)).status, "handled");
  assert.equal(updates.length, 1);
  await assert.rejects(() => client.requestMakerNotification({ ...input,
    recipients: [{ ...input.recipients[0], email: "changed@example.invalid" }] }), /different recipient snapshot/);
});
test("notification requests reject foreign recipients, closed campaigns and unconfirmed readback", async () => {
  for (const kind of ["recipient", "closed", "receipt"] as const) {
    const { row, client, store, updates } = fixture();
    Object.assign(row, { msftcsa_phase: kind === "closed" ? 937670002 : 937670001, msftcsa_name: "Example campaign" });
    if (kind === "receipt") store.update = async () => { /* Simulate an accepted request with an unreadable/unconfirmed receipt. */ };
    await assert.rejects(() => client.requestMakerNotification({ campaignId, requestId: itemId, makerLink: null,
      recipients: [{ objectId: kind === "recipient" ? userId : objectId, displayName: "Example maker", email: "maker@example.invalid" }],
    }), kind === "closed" ? /Only an active campaign/ : kind === "recipient" ? /outside the current campaign/ : /not confirmed/);
    assert.equal(updates.length, 0);
  }
});
