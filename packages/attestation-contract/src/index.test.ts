import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AttestationContractError, attestationResourceKey, groupCampaignRecipients,
  parseAttestationSubmission, parseCampaignSeed, parseCampaignQueryRequest, parseQueryProvenance,
  campaignTargetDateStatus, parseCampaignTargetDate,
} from "./index.ts";
import type { CampaignSeed, QueryProvenance } from "./index.ts";

const tenant = "00000000-0000-0000-0000-000000000001";
const environment = "00000000-0000-0000-0000-000000000002";
const otherEnvironment = "00000000-0000-0000-0000-000000000003";
const owner = "00000000-0000-0000-0000-00000000000a";
const otherOwner = "00000000-0000-0000-0000-000000000005";
const request = "00000000-0000-0000-0000-000000000006";

function campaign(): CampaignSeed {
  return {
    schemaVersion: 1, requestId: request, tenantId: tenant,
    title: "Synthetic resource review", instructions: "Review these synthetic resources.",
    capturedAt: "2026-01-01T00:00:00.000Z",
    scope: { kind: "selected", environmentIds: [environment] },
    selection: "all-matching", inventoryComplete: true,
    resources: [{
      id: "synthetic-app", type: "microsoft.powerapps/canvasapps", name: "Synthetic app",
      environmentId: environment, environmentName: "Example environment", ownerId: owner,
    }],
  };
}

function query(): QueryProvenance {
  return {
    schemaVersion: 1,
    provider: "power-platform-query-resources",
    authoredDefinitionJson: ' { "mode": "basic", "resourceTypes": ["microsoft.powerapps/canvasapps"] } \n',
    boundClausesJson: `[ { "$type": "where", "FieldName": "type", "Operator": "==", "Values": ["'microsoft.powerapps/canvasapps'"] } ]\n`,
    initialOptions: { Top: 500, Skip: 0, SkipToken: "" },
    kql: 'Resources\n| where type == "microsoft.powerapps/canvasapps"\n',
  };
}

test("campaign descriptions stay distinct from maker messages and target dates are optional calendar guidance", () => {
  const parsed = parseCampaignSeed({ ...campaign(), description: "Admin technical rationale",
    instructions: "Maker purpose and request", targetDate: "2026-01-01" });
  assert.equal(parsed.description, "Admin technical rationale");
  assert.equal(parsed.instructions, "Maker purpose and request");
  assert.equal(parsed.targetDate, "2026-01-01");
  assert.equal(Object.hasOwn(parseCampaignSeed(campaign()), "targetDate"), false);
  assert.equal(parseCampaignTargetDate(""), null);
  assert.equal(parseCampaignTargetDate("2028-02-29"), "2028-02-29");
  for (const date of ["2027-02-29", "2026-04-31", "2026-1-2", "2026-12-01T00:00:00Z", "0000-01-01"]) {
    assert.throws(() => parseCampaignSeed({ ...campaign(), targetDate: date }), /targetDate/);
  }
});

test("target status distinguishes past/today/next-seven-days without imposing a response cutoff", () => {
  const now = new Date(2026, 11, 8, 23, 30);
  assert.equal(campaignTargetDateStatus(null, now), "no-date");
  assert.equal(campaignTargetDateStatus("2026-12-07", now), "overdue");
  assert.equal(campaignTargetDateStatus("2026-12-08", now), "today");
  assert.equal(campaignTargetDateStatus("2026-12-15", now), "due-soon");
  assert.equal(campaignTargetDateStatus("2026-12-16", now), "upcoming");
});

test("archives exact authored JSON, bound clauses and readable query without mutating them", () => {
  const input = { ...campaign(), query: query() };
  const parsed = parseCampaignSeed(input);
  assert.deepEqual(parsed.query, input.query);
  assert.notEqual(parsed.query, input.query);
  assert.notEqual(parsed.query?.initialOptions, input.query.initialOptions);
  assert.equal(parsed.query?.boundClausesJson, input.query.boundClausesJson);
  assert.equal(parsed.query?.authoredDefinitionJson, input.query.authoredDefinitionJson);
  assert.equal(parsed.query?.kql, input.query.kql);
  assert.equal(Object.hasOwn(parseCampaignSeed(campaign()), "query"), false);
});

test("keeps a query-only request distinct from completed snapshot campaigns", () => {
  const input = {
    schemaVersion: 1, populationMode: "query-request", requestId: request, tenantId: tenant,
    title: "Future synthetic query", instructions: "", scope: campaign().scope, query: query(),
  };
  const parsed = parseCampaignQueryRequest(input);
  assert.deepEqual(parsed, input);
  assert.equal(Object.hasOwn(parsed, "capturedAt"), false);
  assert.equal(Object.hasOwn(parsed, "resources"), false);
  assert.throws(() => parseCampaignSeed(input), AttestationContractError);
  assert.throws(() => parseCampaignQueryRequest(campaign()), AttestationContractError);
  for (const patch of [
    { query: undefined }, { populationMode: "app-snapshot" }, { schemaVersion: 2 },
    { resources: [] }, { capturedAt: campaign().capturedAt }, { inventoryComplete: true },
  ]) {
    assert.throws(() => parseCampaignQueryRequest({ ...input, ...patch }), AttestationContractError);
  }
});

test("rejects malformed archives and continuation options without echoing query literals", () => {
  for (const patch of [
    { schemaVersion: 2 }, { provider: "arbitrary-http" }, { kql: " " },
    { authoredDefinitionJson: "synthetic-private-input" }, { authoredDefinitionJson: "[]" },
    { boundClausesJson: "null" }, { boundClausesJson: "[]" }, { boundClausesJson: '["where"]' },
    { boundClausesJson: '[{"$type":""}]' }, { boundClausesJson: "[{}]" },
    { initialOptions: { Top: 500, Skip: 500, SkipToken: "synthetic-private-input" } },
    { initialOptions: { Top: 500, Skip: 0, SkipToken: "synthetic-private-input" } },
    { initialOptions: { Top: 501, Skip: 0, SkipToken: "" } },
    { initialOptions: { Top: 0, Skip: 0, SkipToken: "" } },
    { initialOptions: { Top: 2.5, Skip: 0, SkipToken: "" } },
    { initialOptions: { Top: 500, Skip: 0, SkipToken: "", forceFresh: true } },
  ]) {
    assert.throws(() => parseQueryProvenance({ ...query(), ...patch }),
      (error: unknown) => error instanceof AttestationContractError &&
        !error.message.includes("synthetic-private-input"));
  }
});

test("enforces the serialized parent archive limit including JSON escaping", () => {
  assert.throws(() => parseQueryProvenance({ ...query(), kql: "x".repeat(100001) }), /text limit/);
  const input = { ...query(), authoredDefinitionJson: JSON.stringify({ text: '"'.repeat(300000) }) };
  assert.ok(input.authoredDefinitionJson.length < 1048576);
  assert.throws(() => parseQueryProvenance(input), /serialized query archive/);
  assert.throws(() => parseQueryProvenance({
    ...query(), authoredDefinitionJson: JSON.stringify({ text: "x".repeat(1048576) }),
  }), /query archive limit/);
});

test("rejects payloads that cannot fit campaign, snapshot, scope or response storage", () => {
  const input = {
    ...campaign(), title: "x".repeat(200), instructions: "x".repeat(20000),
    resources: [{
      ...campaign().resources[0], id: "x".repeat(2000), name: "x".repeat(400),
      environmentName: "x".repeat(200),
    }],
  };
  assert.doesNotThrow(() => parseCampaignSeed(input));
  for (const patch of [{ title: "x".repeat(201) }, { instructions: "x".repeat(20001) }]) {
    assert.throws(() => parseCampaignSeed({ ...input, ...patch }), /storage limit/);
  }
  for (const patch of [
    { id: "x".repeat(2001) }, { name: "x".repeat(401) }, { environmentName: "x".repeat(201) },
  ]) {
    assert.throws(() => parseCampaignSeed({ ...input, resources: [{ ...input.resources[0], ...patch }] }), /storage limit/);
  }
  assert.throws(() => parseCampaignSeed({
    ...input, scope: { kind: "selected", environmentIds: Array.from({ length: 600 }, (_, index) =>
      `00000000-0000-0000-0000-${index.toString(16).padStart(12, "0")}`) },
  }), /serialized scope/);
  const submission = {
    schemaVersion: 1, requestId: request, itemId: environment, cycle: 1, choice: "keep",
    comment: "x".repeat(10000),
  };
  assert.doesNotThrow(() => parseAttestationSubmission(submission));
  assert.throws(() => parseAttestationSubmission({ ...submission, comment: `${submission.comment}x` }), /storage limit/);
});

test("preserves explicit scope, normalizes identities, and does not mutate the source", () => {
  const input = {
    ...campaign(),
    resources: [{ ...campaign().resources[0], type: "MICROSOFT.POWERAPPS/CANVASAPPS" }],
  };
  input.scope = { kind: "selected", environmentIds: [` {${environment.toUpperCase()}} `, environment] };
  input.resources[0].ownerId = ` {${owner.toUpperCase()}} `;
  const before = JSON.stringify(input);
  const parsed = parseCampaignSeed(input);
  assert.deepEqual(parsed.scope, { kind: "selected", environmentIds: [environment] });
  assert.equal(parsed.resources[0].ownerId, owner);
  assert.equal(parsed.resources[0].type, "microsoft.powerapps/canvasapps");
  assert.equal(JSON.stringify(input), before);
  parsed.resources[0].name = "Changed copy";
  assert.equal(input.resources[0].name, "Synthetic app");
});

test("accepts Default environment identifiers and explicit selected subsets", () => {
  const input = campaign();
  input.scope = { kind: "selected", environmentIds: [`Default-${tenant}`] };
  input.resources[0].environmentId = `DEFAULT-${tenant}`;
  input.selection = "selected";
  assert.deepEqual(parseCampaignSeed(input).scope, {
    kind: "selected", environmentIds: [`default-${tenant}`],
  });
  assert.equal(parseCampaignSeed(input).selection, "selected");
});

test("rejects empty/ambiguous scopes, incomplete inventory and resources outside scope", () => {
  for (const scope of [undefined, {}, { kind: "selected", environmentIds: [] }, { kind: "all", environmentIds: [] }]) {
    assert.throws(() => parseCampaignSeed({ ...campaign(), scope }), AttestationContractError);
  }
  assert.throws(() => parseCampaignSeed({ ...campaign(), inventoryComplete: false }), /complete source inventory/);
  const input = campaign();
  input.resources[0].environmentId = otherEnvironment;
  assert.throws(() => parseCampaignSeed(input), /outside the selected scope/);
});

test("keys include tenant, environment, type and resource ID without delimiter collisions", () => {
  const row = campaign().resources[0];
  const key = attestationResourceKey(tenant, row);
  assert.notEqual(key, attestationResourceKey(otherOwner, row));
  assert.notEqual(key, attestationResourceKey(tenant, { ...row, environmentId: otherEnvironment }));
  assert.notEqual(key, attestationResourceKey(tenant, { ...row, type: "microsoft.copilotstudio/agents" }));
  assert.notEqual(key, attestationResourceKey(tenant, { ...row, id: `${row.id}::other` }));
  assert.equal(key, attestationResourceKey(tenant, { ...row, id: row.id.toUpperCase() }));
});

test("deduplicates equivalent snapshots but rejects conflicting names and owners", () => {
  const input = campaign();
  input.resources.push({ ...input.resources[0], id: input.resources[0].id.toUpperCase() });
  assert.equal(parseCampaignSeed(input).resources.length, 1);
  input.resources[1].ownerId = otherOwner;
  assert.throws(() => parseCampaignSeed(input), /conflicting snapshots/);
  input.resources[1] = { ...input.resources[0], name: "A conflicting name" };
  assert.throws(() => parseCampaignSeed(input), /conflicting snapshots/);
});

test("groups owner-only assignments across families while retaining environment-specific resources", () => {
  const input = campaign();
  input.scope = { kind: "all" };
  input.resources.push(
    { ...input.resources[0], environmentId: otherEnvironment },
    { ...input.resources[0], type: "microsoft.copilotstudio/agents", ownerId: otherOwner },
  );
  const groups = groupCampaignRecipients(input);
  assert.equal(groups.length, 2);
  assert.equal(groups.find((group) => group.ownerId === owner)?.resources.length, 2);
  assert.equal(groups.find((group) => group.ownerId === otherOwner)?.resources[0].type, "microsoft.copilotstudio/agents");
});

test("rejects raw bags, contacts, creator fallbacks and unsupported fields instead of exporting them", () => {
  for (const extra of [{ properties: { secret: "synthetic" } }, { mail: "example@example.invalid" }, { createdBy: owner }]) {
    assert.throws(() => parseCampaignSeed({ ...campaign(), resources: [{ ...campaign().resources[0], ...extra }] }), /unsupported fields/);
  }
  assert.throws(() => parseCampaignSeed({ ...campaign(), simulatedAt: "synthetic" }), /unsupported fields/);
  assert.throws(() => parseCampaignSeed({ ...campaign(), resources: [{ ...campaign().resources[0], ownerId: "" }] }), /ownerId/);
});

test("rejects malformed or unsupported resource identities and provenance", () => {
  for (const row of [
    { ...campaign().resources[0], type: "microsoft.powerplatform/environments" },
    { ...campaign().resources[0], environmentId: "Default-not-a-guid" },
    { ...campaign().resources[0], id: " " },
    { ...campaign().resources[0], ownerId: "not-an-object-id" },
  ]) {
    assert.throws(() => parseCampaignSeed({ ...campaign(), resources: [row] }), AttestationContractError);
  }
  for (const capturedAt of ["not-a-date", "2026-02-31T00:00:00.000Z"]) {
    assert.throws(() => parseCampaignSeed({ ...campaign(), capturedAt }), /timestamp/);
  }
  assert.throws(() => parseCampaignSeed({ ...campaign(), schemaVersion: 2 }), /unsupported version/);
  assert.throws(() => parseCampaignSeed({ ...campaign(), resources: [] }), /at least one/);
});

test("submission keeps all three outcomes distinct and accepts comments without invented actor/time", () => {
  for (const choice of ["keep", "retire", "not-mine"]) {
    const parsed = parseAttestationSubmission({
      schemaVersion: 1, requestId: request, itemId: environment, cycle: 2,
      choice, comment: "  Synthetic explanation  ",
    });
    assert.equal(parsed.choice, choice);
    assert.equal(parsed.comment, "Synthetic explanation");
    assert.equal(parsed.cycle, 2);
    assert.equal(Object.hasOwn(parsed, "actorId"), false);
  }
  assert.equal(parseAttestationSubmission({
    schemaVersion: 1, requestId: request, itemId: environment, cycle: 1, choice: "keep", comment: "",
  }).comment, "");
});

test("rejects forged attribution, invalid cycles and unknown choices before backend processing", () => {
  const submission = {
    schemaVersion: 1, requestId: request, itemId: environment, cycle: 1, choice: "keep", comment: "",
  };
  for (const patch of [
    { actorId: owner }, { submittedAt: "2026-01-01T00:00:00.000Z" }, { ownerId: owner },
    { cycle: 0 }, { cycle: 1.5 }, { cycle: Number.MAX_SAFE_INTEGER + 1 },
    { choice: "delete" }, { itemId: "invalid" }, { schemaVersion: 2 }, { comment: null },
  ]) {
    assert.throws(() => parseAttestationSubmission({ ...submission, ...patch }), AttestationContractError);
  }
});

test("validation errors identify the field without reflecting private input content", () => {
  assert.throws(() => parseCampaignSeed({ ...campaign(), tenantId: "synthetic-private-input" }),
    (error: unknown) => error instanceof AttestationContractError &&
      error.message.includes("campaign.tenantId") && !error.message.includes("synthetic-private-input"));
});
