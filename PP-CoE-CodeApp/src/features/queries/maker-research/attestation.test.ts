import { describe, expect, it } from "vitest";
import { attestationCandidates, createResearchAttestation, type AttestationSnapshot } from "./attestation";
import { researchResources } from "./model";
import type { IdentityOutcome } from "./discovery";

const owner = "11111111-1111-1111-1111-111111111111";
const creator = "22222222-2222-2222-2222-222222222222";
const environmentId = "33333333-3333-3333-3333-333333333333";
const details = { requestId: creator, tenantId: owner, title: "Synthetic campaign", instructions: "Review these resources." };
const resource = (id: string, ownerId = owner) => ({
  name: id, type: "microsoft.powerapps/canvasapps",
  properties: { displayName: `App ${id}`, environmentId, ownerId, createdBy: creator },
});
const found = (id: string): IdentityOutcome => ({ status: "found", user: { id, displayName: "Example maker" } });
function snapshot(): AttestationSnapshot {
  return {
    resources: researchResources([resource("one"), resource("two", "")], new Map()),
    scope: { allEnvironments: false, environmentIds: [environmentId], makerId: creator,
      relationship: "createdBy", agentsOnly: false, exercise: "resources" },
    capturedAt: "2026-01-01T00:00:00.000Z", selected: false, batchSize: 100,
    authoredDefinitionJson: '{"source":"builder","scope":{"allEnvironments":false}}',
    boundClausesJson: '[{"$type":"where","condition":"environmentId == example"}]', kql: "resources | project name",
  };
}
describe("research attestation snapshots", () => {
  it("uses resolved current owners without requiring email or substituting a creator", () => {
    const source = snapshot();
    const candidates = attestationCandidates(source.resources, new Map([[owner, found(owner)], [creator, found(creator)]]));
    expect(candidates.eligible).toEqual([source.resources[0]]);
    expect(candidates.excluded).toHaveLength(1);
    expect(candidates.excluded[0].reason).toContain("Missing or invalid current-owner");
  });
  it("excludes disabled, missing, unresolved and mismatched owner identities", () => {
    for (const outcome of [
      { status: "missing" }, { status: "pending" }, { status: "failed", error: "Synthetic lookup failure" },
      found(creator), { status: "found", user: { id: owner, displayName: "Example maker", enabled: false } },
    ] satisfies IdentityOutcome[]) {
      expect(attestationCandidates(snapshot().resources, new Map([[owner, outcome]])).eligible).toEqual([]);
    }
  });
  it("archives the executed query and scope verbatim, explicitly identifying excluded subsets", () => {
    const source = snapshot();
    const seed = createResearchAttestation(source, [source.resources[0]], details);
    expect(seed).toMatchObject({
      capturedAt: source.capturedAt, scope: { kind: "selected", environmentIds: [environmentId] }, selection: "selected",
      query: {
        authoredDefinitionJson: source.authoredDefinitionJson, boundClausesJson: source.boundClausesJson,
        kql: source.kql, initialOptions: { Top: 100, Skip: 0, SkipToken: "" },
      },
    });
    expect(seed.resources[0].ownerId).toBe(owner);
    expect(seed.resources[0]).not.toHaveProperty("createdBy");
    expect(source.resources).toHaveLength(2);
  });
  it("rejects same-key owner or resource substitutions outside the captured snapshot", () => {
    const source = snapshot();
    for (const patch of [{ ownerId: creator }, { id: "another-resource" }, { name: "Changed after capture" }]) {
      expect(() => createResearchAttestation(source, [{ ...source.resources[0], ...patch }], details))
        .toThrow("differs from the captured resource result");
    }
  });
  it("captures only allowlisted navigation from the original inventory snapshot, not an eligible-row replacement", () => {
    const source = snapshot();
    const original = {
      ...resource("app"), type: "microsoft.powerapps/modeldrivenapps",
      properties: { ...resource("app").properties, appModuleId: creator, logicalName: "Example_Review",
        privatePayload: "Never copy this" },
    };
    source.resources = researchResources([original], new Map());
    const replacement = { ...source.resources[0], properties: { logicalName: "Injected" } };
    const seed = createResearchAttestation(source, [replacement], details);
    expect(seed.resources[0].navigation).toEqual({ schemaVersion: 1, appModuleId: creator, logicalName: "Example_Review" });
    expect(JSON.stringify(seed.resources)).not.toContain("privatePayload");
    original.type = "microsoft.powerapps/apps";
    source.resources = researchResources([{ ...original, properties: { ...original.properties, subType: "microsoftApp" } }], new Map());
    expect(createResearchAttestation(source, source.resources, details).resources[0].navigation)
      .toEqual({ schemaVersion: 1, subType: "microsoftApp" });
  });
});
