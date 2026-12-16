import { parseCampaignSeed, parseResourceNavigation, type CampaignSeed, type QueryProvenance } from "@ppcoe/attestation-contract";
import { GUID, normalizeGuid, type ResearchResource, type ResearchScope } from "./model";
import type { IdentityResults } from "./discovery";
import { readRowProperty } from "../../../shared/record-properties";

function capturedNavigation(resource: ResearchResource) {
  const fields = resource.type === "microsoft.powerapps/modeldrivenapps" ? ["appModuleId", "logicalName"] :
    resource.type === "microsoft.powerapps/apps" ? ["subType"] : [];
  const values = fields.flatMap((field) => {
    const value = readRowProperty(resource, `properties.${field}`);
    return value === undefined || value === null || value === "" ? [] : [[field, value]];
  });
  return values.length ? parseResourceNavigation({ schemaVersion: 1, ...Object.fromEntries(values) }) : null;
}

export interface AttestationSnapshot {
  resources: ResearchResource[];
  scope: ResearchScope;
  capturedAt: string;
  authoredDefinitionJson: string;
  boundClausesJson: string;
  batchSize: number;
  kql: string;
  selected: boolean;
}

export function attestationCandidates(resources: ResearchResource[], identities: IdentityResults) {
  const eligible: ResearchResource[] = [];
  const excluded: { resource: ResearchResource; reason: string }[] = [];
  for (const resource of resources) {
    const owner = normalizeGuid(resource.ownerId);
    const result = identities.get(owner);
    const reason = !GUID.test(owner) ? "Missing or invalid current-owner GUID" :
      !result || result.status === "pending" ? "Current-owner lookup not completed" :
        result.status === "failed" ? `Current-owner lookup failed: ${result.error}` :
          result.status === "missing" ? "No current user resolved; object type is unknown" :
            normalizeGuid(result.user.id) !== owner ? "Current-owner lookup returned a different identity" :
              result.user.enabled === false ? "Current-owner account is disabled" : undefined;
    if (reason) excluded.push({ resource, reason });
    else eligible.push(resource);
  }
  return { eligible, excluded };
}

export function createResearchAttestation(
  snapshot: AttestationSnapshot, eligible: ResearchResource[],
  details: { requestId: string; tenantId: string; title: string; instructions: string; description?: string; targetDate?: string | null },
): CampaignSeed {
  const available = new Map(snapshot.resources.map((resource) => [resource.key, resource]));
  const fields = ["id", "type", "name", "environmentId", "environment", "ownerId"] as const;
  if (eligible.some((resource) => {
    const captured = available.get(resource.key);
    return !captured || fields.some((field) => captured[field] !== resource[field]);
  })) throw new Error("An assignment differs from the captured resource result.");
  const query: QueryProvenance = {
    schemaVersion: 1, provider: "power-platform-query-resources",
    authoredDefinitionJson: snapshot.authoredDefinitionJson, boundClausesJson: snapshot.boundClausesJson,
    initialOptions: { Top: snapshot.batchSize, Skip: 0, SkipToken: "" }, kql: snapshot.kql,
  };
  return parseCampaignSeed({
    schemaVersion: 1, ...details, capturedAt: snapshot.capturedAt,
    scope: snapshot.scope.allEnvironments ? { kind: "all" } : { kind: "selected", environmentIds: snapshot.scope.environmentIds },
    selection: snapshot.selected || eligible.length !== snapshot.resources.length ? "selected" : "all-matching",
    inventoryComplete: true, query,
    resources: eligible.map((candidate) => {
      const resource = available.get(candidate.key);
      if (!resource) throw new Error("An assignment differs from the captured resource result.");
      return {
        id: resource.id, type: resource.type, name: resource.name,
        environmentId: resource.environmentId, environmentName: resource.environment, ownerId: resource.ownerId,
        navigation: capturedNavigation(resource),
      };
    }),
  });
}
