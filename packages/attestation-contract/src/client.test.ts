import assert from "node:assert/strict";
import { test } from "node:test";
import { createAttestationClient } from "./client.ts";
import { parseAttestationCampaigns, parseAttestationItems } from "./index.ts";
import type { AttestationCommand, AttestationItemView, CampaignSeed } from "./index.ts";

const guid = (index: number) => `00000000-0000-0000-0000-${index.toString(16).padStart(12, "0")}`;
const campaignId = guid(1);
function item(patch: Partial<AttestationItemView> = {}): AttestationItemView {
  return {
    itemId: guid(2), campaignId, campaignTitle: "Synthetic review", instructions: "",
    resourceId: "synthetic-app", resourceName: "Synthetic app", resourceType: "microsoft.powerapps/canvasapps",
    environmentId: guid(3), environmentName: "Example environment", cycle: 1, isCurrent: true,
    choice: null, comment: "", submittedAt: null, campaignPhase: "active", ...patch,
  };
}
function seed(count = 1): CampaignSeed {
  return {
    schemaVersion: 1, requestId: guid(4), tenantId: guid(5), title: "Synthetic review", instructions: "",
    capturedAt: "2026-01-01T00:00:00.000Z", scope: { kind: "all" }, selection: "all-matching",
    inventoryComplete: true, resources: Array.from({ length: count }, (_, index) => ({
      id: `synthetic-${index}`, name: `Synthetic ${index}`, type: "microsoft.powerapps/canvasapps",
      environmentId: guid(3), environmentName: "Example environment", ownerId: guid(6),
    })),
  };
}

test("loads every page without passing a campaign link off as authorization", async () => {
  const requests: AttestationCommand[] = [];
  const client = createAttestationClient(async (command) => {
    requests.push(command);
    return requests.length === 1 ? { items: [item()], nextPage: "next" } :
      { items: [item({ itemId: guid(7), cycle: 2 })], nextPage: null };
  });
  assert.equal((await client.mine(campaignId)).length, 2);
  assert.deepEqual(requests, [
    { operation: "mine", campaignId, page: null }, { operation: "mine", campaignId, page: "next" },
  ]);
});

test("rejects repeating pages, duplicate rows and incomplete responses instead of returning partial data", async () => {
  for (const mode of ["token", "row", "missing-token", "failure"]) {
    let calls = 0;
    const client = createAttestationClient(async () => {
      calls++;
      if (calls === 1) return { items: [item()], nextPage: "next" };
      if (mode === "failure") throw new Error("Synthetic read failure");
      if (mode === "missing-token") return { items: [] };
      return { items: mode === "row" ? [item()] : [], nextPage: mode === "token" ? "next" : null };
    });
    await assert.rejects(() => client.mine());
    assert.equal(calls, 2);
  }
});

test("validates response choices, timestamps and campaign state, accepting Dataverse timestamps", () => {
  assert.equal(parseAttestationItems({ items: [item({
    choice: "keep", submittedAt: "2026-01-01T00:00:00Z",
  })], nextPage: null }).items[0].choice, "keep");
  for (const patch of [
    { choice: "keep" }, { submittedAt: "2026-01-01T00:00:00Z" },
    { choice: "other" }, { cycle: 0 }, { isCurrent: "true" },
    { choice: "keep", submittedAt: "1" }, { queryDefinition: "private query" },
  ]) {
    assert.throws(() => parseAttestationItems({ items: [{ ...item(), ...patch }], nextPage: null }));
  }
  const campaign = {
    campaignId, title: "Synthetic review", phase: "preparing", populationMode: "query-request",
    expectedItems: null, capturedAt: null, scopeJson: '{"kind":"all"}', queryText: "",
    createdAt: "2026-01-01T00:00:00Z",
  };
  assert.equal(parseAttestationCampaigns({ campaigns: [campaign], nextPage: null }).campaigns[0].expectedItems, null);
  assert.throws(() => parseAttestationCampaigns({ campaigns: [{ ...campaign, phase: "unknown" }], nextPage: null }));
});

test("batches all assignments, activates last and safely reuses the same seed after a failed batch", async () => {
  const commands: AttestationCommand[] = [];
  let fail = true;
  const client = createAttestationClient(async (command) => {
    commands.push(command);
    if (command.operation === "stage") {
      if (fail && command.resources.length === 1) { fail = false; throw new Error("Synthetic timeout"); }
      return { campaignId, stagedCount: command.resources.length };
    }
    return { campaignId, phase: command.operation === "activate" ? "active" : "preparing" };
  });
  const input = seed(201);
  await assert.rejects(() => client.create(input), /Synthetic timeout/);
  assert.equal(commands.some((command) => command.operation === "activate"), false);
  const receipt = await client.create(input);
  assert.equal(receipt.phase, "active");
  assert.deepEqual(commands[0], commands[3]);
  assert.equal(commands.filter((command) => command.operation === "stage").length, 4);
  assert.equal(commands.at(-1)?.operation, "activate");
  assert.equal(commands[0]?.operation === "begin" && commands[0].populationMode === "app-snapshot" ?
    commands[0].expectedItems : null, 201);
});

test("does not stage into a completed retry or accept activation of a different campaign", async () => {
  let calls = 0;
  const active = createAttestationClient(async () => { calls++; return { campaignId, phase: "active" }; });
  await active.create(seed());
  assert.equal(calls, 1);
  for (const operation of ["stage", "activate"]) {
    const client = createAttestationClient(async (command) => {
      if (command.operation === "stage") return { campaignId: operation === "stage" ? guid(9) : campaignId, stagedCount: 1 };
      return { campaignId: command.operation === operation ? guid(9) : campaignId,
        phase: command.operation === "activate" ? "active" : "preparing" };
    });
    await assert.rejects(() => client.create(seed()), /different campaign|activation was not confirmed/);
  }
});

test("confirms the exact accepted response and refuses inconsistent receipts", async () => {
  const submission = { schemaVersion: 1 as const, requestId: guid(8), itemId: guid(2), cycle: 1,
    choice: "keep" as const, comment: " Needed " };
  const accepted = item({ choice: "keep", comment: "Needed", submittedAt: "2026-01-01T00:00:00Z" });
  const client = createAttestationClient(async (command) => {
    assert.deepEqual(command, { operation: "submit", submission: { ...submission, comment: "Needed" } });
    return { item: accepted };
  });
  assert.deepEqual(await client.submit(submission), accepted);
  for (const patch of [{ itemId: guid(9) }, { cycle: 2 }, { choice: "retire" as const }, { comment: "Different" }]) {
    await assert.rejects(() => createAttestationClient(async () => ({ item: { ...accepted, ...patch } })).submit(submission),
      /did not confirm/);
  }
});

test("validates the delegated caller identity instead of accepting a supplied user filter", async () => {
  const identity = { userId: guid(1), objectId: guid(2), displayName: "Example maker", canAdminister: false };
  const client = createAttestationClient(async (command) => {
    assert.deepEqual(command, { operation: "identity" });
    return identity;
  });
  assert.deepEqual(await client.identity(), identity);
  for (const patch of [{ objectId: "" }, { userId: null }, { displayName: "" },
    { canAdminister: "true" }, { canAdminister: undefined }, { token: "not-an-identity" }]) {
    await assert.rejects(() => createAttestationClient(async () => ({ ...identity, ...patch })).identity());
  }
});

test("rejects rows outside the requested campaign for maker and administrator reads", async () => {
  const client = createAttestationClient(async () => ({
    items: [item({ campaignId: guid(99) })], nextPage: null,
  }));
  await assert.rejects(() => client.mine(campaignId), /different campaign/);
  await assert.rejects(() => client.track(campaignId), /different campaign/);
});
