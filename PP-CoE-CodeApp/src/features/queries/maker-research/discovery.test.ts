import { beforeEach, describe, expect, it, vi } from "vitest";
const { lookupUser } = vi.hoisted(() => ({ lookupUser: vi.fn() }));
vi.mock("../../../data/userEnrichment", async (original) => ({ ...await original<typeof import("../../../data/userEnrichment")>(), lookupUser }));
import { duplicateMailIds, exceptionCsv, groupMakerResources, identityExceptions, identityIssue, makerRole, ownerIssue, ownerRevision, resolveMakerIds, type IdentityOutcome } from "./discovery";
import { researchResources } from "./model";
import type { ResearchViews } from "./resourceColumns";

const alex = "11111111-1111-1111-1111-111111111111", sam = "22222222-2222-2222-2222-222222222222";
const env = "33333333-3333-3333-3333-333333333333", other = "44444444-4444-4444-4444-444444444444";
const record = (id: string, createdBy = alex, ownerId = sam, environmentId = env) => ({
  name: id, type: "microsoft.powerapps/canvasapps", properties: { displayName: `App ${id}`, environmentId, createdBy, ownerId },
});
const found = (id: string, mail = `${id === alex ? "alex" : "sam"}@example.test`): IdentityOutcome =>
  ({ status: "found", user: { id, displayName: id === alex ? "Alex" : "Sam", mail } });
beforeEach(() => { lookupUser.mockReset(); });
describe("Query-first maker attribution", () => {
  it("shows both roles without duplicate rows, preserves environment identity, and excludes creator-only matches from owner sets", () => {
    const resources = researchResources([record("one"), record("two", alex, alex), record("one", alex, sam, other)], new Map());
    const groups = groupMakerResources([...resources, resources[0]]);
    const a = groups.find((group) => group.id === alex)!, s = groups.find((group) => group.id === sam)!;
    expect(a).toMatchObject({ both: 1 });
    expect(a.created).toHaveLength(3); expect(a.owned).toHaveLength(1); expect(a.resources).toHaveLength(3);
    expect(s.created).toHaveLength(0); expect(s.owned).toHaveLength(2); expect(s.resources).toHaveLength(2);
    expect(makerRole(a.owned[0], alex)).toBe("Both");
    expect(makerRole(resources[0], alex)).toBe("Creator");
    expect(makerRole(resources[0], sam)).toBe("Current owner");
  });
  it("requires reported mail and an enabled-or-unreported account, flags duplicate owner addresses, and never substitutes creator", () => {
    expect(identityIssue({ status: "found", user: { id: alex, displayName: "Alex", upn: "alex@example.test" } })).toContain("No reported mail");
    expect(identityIssue({ status: "found", user: { id: alex, displayName: "Alex", mail: "alex@example.test", enabled: false } })).toContain("disabled");
    expect(identityIssue(found(alex, "alex@example.test\r\nBcc: other@example.test"))).toContain("Invalid");
    const groups = groupMakerResources(researchResources([record("a", alex, alex), record("b", sam, sam), record("c", other, sam)], new Map()));
    const results = new Map([[alex, found(alex, "Same@example.test")], [sam, found(sam, "same@example.test")], [other, found(other, "same@example.test")]]);
    const duplicates = duplicateMailIds(groups, results);
    expect([...duplicates]).toEqual([alex, sam]);
    expect(ownerIssue(groups.find((group) => group.id === other)!, results, duplicates)).toContain("creator only");
    expect(ownerIssue(groups[0], results, duplicates)).toContain("Duplicate");
  });
  it("exports role-specific gaps while a good owner stays eligible, retaining original IDs and formula safety", () => {
    const resources = researchResources([record("=unsafe", alex.toUpperCase(), sam), record("missing", "", "")], new Map());
    const groups = groupMakerResources(resources);
    const results = new Map<string, IdentityOutcome>([[alex, { status: "missing" }], [sam, found(sam)]]);
    const rows = identityExceptions(resources, groups, results);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ Relationship: "Creator", "Reported identity ID": alex.toUpperCase() });
    expect(rows[0].Reason).not.toMatch(/deleted user|service principal/i);
    expect(rows.filter((row) => row["Resource ID"] === "missing")).toHaveLength(2);
    expect(ownerIssue(groups.find((group) => group.id === sam)!, results, new Set())).toBeUndefined();
    expect(exceptionCsv(rows)).toContain("'=unsafe");
    expect(exceptionCsv(rows)).not.toContain("properties");
  });
  it("ties a simulated draft revision to owner-only content, not table filters or widths", () => {
    const resources = researchResources([record("a"), record("b", alex, alex)], new Map());
    const group = groupMakerResources(resources).find((value) => value.id === sam)!;
    const user = { id: sam, displayName: "Sam", mail: "sam@example.test" }, draft = { message: "Review these", signature: "Admin" };
    const view: ResearchViews = { All: { version: 1, columns: ["name"], filters: {}, widths: {} } };
    const revision = ownerRevision(group, user, draft, view);
    expect(revision).not.toContain("App b");
    expect(ownerRevision(group, user, draft, { All: { ...view.All!, filters: { name: { op: "contains", value: "x" } }, widths: { name: 400 } } })).toBe(revision);
    expect(ownerRevision(group, user, { ...draft, message: "Changed" }, view)).not.toBe(revision);
    expect(ownerRevision(group, user, draft, {})).not.toBe(revision);
  });
});
describe("Bounded referenced-identity lookup", () => {
  it("deduplicates referenced GUIDs, retains mixed outcomes and continues after errors", async () => {
    lookupUser.mockImplementation(async (id: string) => id === alex ? { ok: true, data: { id, displayName: "Alex" } } : id === sam ?
      { ok: true, data: null } : { ok: false, error: "Permission denied" });
    const outcomes = new Map<string, IdentityOutcome>();
    await resolveMakerIds([alex, alex.toUpperCase(), sam, other, "invalid"], (id, value) => outcomes.set(id, value), () => false);
    expect(lookupUser).toHaveBeenCalledTimes(3);
    expect(outcomes.get(alex)?.status).toBe("found"); expect(outcomes.get(sam)?.status).toBe("missing");
    expect(outcomes.get(other)).toEqual({ status: "failed", error: "Permission denied" });
  });
  it("caps concurrent work and ignores results/remaining work after cancellation", async () => {
    let active = 0, maximum = 0, cancelled = false;
    const releases: (() => void)[] = [];
    lookupUser.mockImplementation((id: string) => new Promise((resolve) => {
      active++; maximum = Math.max(maximum, active);
      releases.push(() => { active--; resolve({ ok: true, data: { id, displayName: id } }); });
    }));
    const callback = vi.fn();
    const ids = Array.from({ length: 10 }, (_, index) => `${String(index + 1).padStart(8, "0")}-1111-1111-1111-111111111111`);
    const work = resolveMakerIds(ids, callback, () => cancelled);
    expect(lookupUser).toHaveBeenCalledTimes(4);
    cancelled = true; releases.forEach((release) => release());
    await work;
    expect(maximum).toBe(4); expect(callback).not.toHaveBeenCalled();
    expect(lookupUser).toHaveBeenCalledTimes(4);
  });
  it("surfaces mismatched directory records and thrown lookup errors", async () => {
    lookupUser.mockResolvedValueOnce({ ok: true, data: { id: sam, displayName: "Wrong" } }).mockRejectedValueOnce(new Error("Offline"));
    const outcomes = new Map<string, IdentityOutcome>();
    await resolveMakerIds([alex, sam], (id, value) => outcomes.set(id, value), () => false);
    expect(outcomes.get(alex)).toMatchObject({ status: "failed", error: expect.stringContaining("did not match") });
    expect(outcomes.get(sam)).toEqual({ status: "failed", error: "Offline" });
  });
});
