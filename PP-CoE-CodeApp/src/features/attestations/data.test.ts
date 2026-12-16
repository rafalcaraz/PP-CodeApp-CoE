import { beforeEach, expect, it, vi } from "vitest";
import type { AttestationItemView } from "@ppcoe/attestation-contract";
const { query, itemPage } = vi.hoisted(() => ({ query: vi.fn(), itemPage: vi.fn() }));
vi.mock("../../shared/attestation", () => ({ attestation: { itemPage } }));
vi.mock("../../data/inventory", () => ({
  runRawQuery: query,
  friendlyResourceType: () => "Friendly resource label",
  where: (FieldName: string, Operator: string, Values: string[]) => ({ FieldName, Operator, Values }),
  project: (FieldList: string[]) => ({ FieldList }),
}));
import { checkRetirementInventory, loadCampaignRetirements, loadMakerDraftAssignments } from "./data";
import { campaignBackendUpgrade } from "./backendCompatibility";
const base: AttestationItemView = {
  itemId: "11111111-1111-4111-8111-111111111111", campaignId: "22222222-2222-4222-8222-222222222222",
  campaignTitle: "Synthetic", instructions: "", resourceId: "captured-resource", resourceName: "Example",
  resourceType: "microsoft.copilotstudio/agents", environmentId: "33333333-3333-4333-8333-333333333333",
  environmentName: "Example environment", cycle: 1, isCurrent: true, choice: "retire", comment: "",
  submittedAt: "2026-01-01T00:00:00Z", campaignPhase: "closed",
};
beforeEach(() => { query.mockReset(); itemPage.mockReset(); });
it("identifies the real missing-column response as an upgrade prerequisite, not a transient totals error", () => {
  const payload = { error: { code: "0x80060888", message:
    "Could not find a property named 'msftcsa_retirementstate' on type 'Microsoft.Dynamics.CRM.msftcsa_attestationitem'." } };
  for (const error of [payload, JSON.stringify(payload), new Error(JSON.stringify(payload))]) {
    expect(campaignBackendUpgrade(error)).toContain("npm run dev starts the frontend only");
    expect(campaignBackendUpgrade(error)).toContain("missing msftcsa_retirementstate");
    expect(campaignBackendUpgrade(error)).toContain("Refresh after the approved upgrade");
  }
  expect(campaignBackendUpgrade(new Error("Access denied"))).toBeNull();
  expect(campaignBackendUpgrade(new Error("Could not find a property named 'unrelated_field'"))).toBeNull();
  expect(campaignBackendUpgrade(new Error("Could not find a property named 'msftcsa_resourcenavigation'")))
    .toContain("approved upgrade");
});
it("loads every page for just the chosen maker's current campaign assignments", async () => {
  const ownerId = base.environmentId;
  const first = Array.from({ length: 25 }, (_, i) => ({ ...base, ownerId, itemId: `item-${i}` }));
  itemPage.mockResolvedValueOnce({ rows: first, nextPage: "opaque-cookie" })
    .mockResolvedValueOnce({ rows: [{ ...base, ownerId, itemId: "last-resource" }] });
  const loaded = await loadMakerDraftAssignments(base.campaignId, ownerId, new AbortController().signal);
  expect(loaded).toHaveLength(26);
  expect(itemPage.mock.calls).toEqual([
    [base.campaignId, false, undefined, { ownerId }],
    [base.campaignId, false, "opaque-cookie", { ownerId }],
  ]);
  expect(query).not.toHaveBeenCalled();
});
it("never produces a complete-looking draft from foreign, historical, duplicate or interrupted assignment reads", async () => {
  const ownerId = base.environmentId, owned = { ...base, ownerId };
  for (const invalid of [{ ...owned, campaignId: "another" }, { ...owned, ownerId: "another" }, { ...owned, isCurrent: false }]) {
    itemPage.mockResolvedValueOnce({ rows: [invalid] });
    await expect(loadMakerDraftAssignments(base.campaignId, ownerId, new AbortController().signal)).rejects.toThrow("assignments changed");
  }
  itemPage.mockResolvedValue({ rows: [owned], nextPage: "repeated" });
  await expect(loadMakerDraftAssignments(base.campaignId, ownerId, new AbortController().signal)).rejects.toThrow("paging repeated");
  itemPage.mockReset().mockResolvedValueOnce({ rows: [owned], nextPage: "next" }).mockRejectedValueOnce(new Error("Read failed"));
  await expect(loadMakerDraftAssignments(base.campaignId, ownerId, new AbortController().signal)).rejects.toThrow("Read failed");
  itemPage.mockClear();
  const controller = new AbortController(); controller.abort();
  await expect(loadMakerDraftAssignments(base.campaignId, ownerId, controller.signal)).rejects.toThrow("cancelled");
  expect(itemPage).not.toHaveBeenCalled();
});
it("queries only captured environment/type/IDs with forceFresh and never treats absence as confirmed deletion", async () => {
  query.mockResolvedValue({ ok: true, data: { items: [], resultTruncated: "0" } });
  const result = await checkRetirementInventory([base], new AbortController().signal);
  expect(result.get(base.itemId)).toEqual({ state: "not-found", source: "power-platform-inventory", reason: "complete-inventory" });
  expect(query).toHaveBeenCalledWith([
    expect.objectContaining({ FieldName: "type", Values: ["'microsoft.copilotstudio/agents'"] }),
    expect.objectContaining({ FieldName: "properties.environmentId", Values: [`'${base.environmentId}'`] }),
    expect.objectContaining({ FieldName: "id", Operator: "in", Values: ["'captured-resource'"] }),
    { FieldList: ["id"] },
  ], { Top: 200, Skip: 0, SkipToken: "" }, { forceFresh: true });
});
it("preserves still-present even for a disabled/inactive resource; no usage or deletion inference", async () => {
  query.mockResolvedValue({ ok: true, data: { items: [{ id: base.resourceId, state: "disabled" }], resultTruncated: "0" } });
  expect((await checkRetirementInventory([base], new AbortController().signal)).get(base.itemId)?.state).toBe("still-present");
});
it.each([
  { ok: false, error: "Access denied" },
  { ok: true, data: { items: [], resultTruncated: "unknown" } },
  { ok: true, data: { items: [], resultTruncated: "1" } },
  { ok: true, data: { items: [{ id: "outside-captured-ids" }], resultTruncated: "0" } },
  { ok: true, data: { items: [], resultTruncated: "0", skipToken: "non-advancing" } },
])("reports unable for incomplete or inaccessible inventory, not missing ($ok)", async (response) => {
  query.mockResolvedValue(response);
  const result = await checkRetirementInventory([base], new AbortController().signal);
  expect(result.get(base.itemId)?.state).toBe("unable");
});
it("sends both skip and opaque token, rejects repeated rows, and cancels without returning fresh-looking evidence", async () => {
  query.mockResolvedValueOnce({ ok: true, data: { items: [{ id: base.resourceId }], skipToken: "opaque", resultTruncated: "1" } })
    .mockResolvedValueOnce({ ok: true, data: { items: [{ id: base.resourceId }], resultTruncated: "0" } });
  expect((await checkRetirementInventory([base], new AbortController().signal)).get(base.itemId)?.state).toBe("unable");
  expect(query.mock.calls[1][1]).toEqual({ Top: 200, Skip: 1, SkipToken: "opaque" });
  const controller = new AbortController(); controller.abort();
  await expect(checkRetirementInventory([base], controller.signal)).rejects.toThrow("cancelled");
  await expect(checkRetirementInventory([{ ...base, isCurrent: false }], new AbortController().signal)).rejects.toThrow("current Retire");
});
it("loads every current Retire page, preserving fixed campaign scope, cancellation and repeated-page failures", async () => {
  itemPage.mockResolvedValueOnce({ rows: [base], nextPage: "opaque-cookie" })
    .mockResolvedValueOnce({ rows: [{ ...base, itemId: "another-item" }] });
  const progress = vi.fn(), signal = new AbortController().signal;
  expect(await loadCampaignRetirements(base.campaignId, signal, progress)).toHaveLength(2);
  expect(itemPage.mock.calls).toEqual([
    [base.campaignId, false, undefined, { choice: "retire" }],
    [base.campaignId, false, "opaque-cookie", { choice: "retire" }],
  ]);
  expect(progress).toHaveBeenLastCalledWith(2);
  itemPage.mockResolvedValue({ rows: [base], nextPage: "repeat" });
  await expect(loadCampaignRetirements(base.campaignId, signal, progress)).rejects.toThrow("paging repeated");
  const controller = new AbortController(); controller.abort();
  await expect(loadCampaignRetirements(base.campaignId, controller.signal, progress)).rejects.toThrow("cancelled");
});
