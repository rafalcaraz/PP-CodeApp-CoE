import { lookupUser, type UserRef } from "../../../data/userEnrichment";
import { rowsToCsv } from "../../../utils/csv";
import { GUID, normalizeGuid, resourceFamily, type ResearchResource } from "./model";
import { configuredEmailColumns, type ResearchViews } from "./resourceColumns";
import { spreadsheetText } from "./followup";

export interface MakerAppearance {
  id: string;
  created: ResearchResource[];
  owned: ResearchResource[];
  resources: ResearchResource[];
  both: number;
}
export type IdentityOutcome =
  | { status: "pending" }
  | { status: "found"; user: UserRef }
  | { status: "missing" }
  | { status: "failed"; error: string };
export type IdentityResults = ReadonlyMap<string, IdentityOutcome>;
export interface OwnerDraft { message: string; signature: string; simulatedRevision?: string; simulatedAt?: string }

export function groupMakerResources(resources: ResearchResource[]): MakerAppearance[] {
  const groups = new Map<string, MakerAppearance>();
  for (const resource of new Map(resources.map((row) => [row.key, row])).values()) {
    for (const role of ["created", "owned"] as const) {
      const id = normalizeGuid(role === "created" ? resource.createdBy : resource.ownerId);
      if (!GUID.test(id)) continue;
      let group = groups.get(id);
      if (!group) { group = { id, created: [], owned: [], resources: [], both: 0 }; groups.set(id, group); }
      group[role].push(resource);
    }
  }
  return [...groups.values()].map((group) => {
    const created = new Set(group.created.map((resource) => resource.key));
    return { ...group, both: group.owned.filter((resource) => created.has(resource.key)).length,
      resources: [...new Map([...group.created, ...group.owned].map((resource) => [resource.key, resource])).values()] };
  });
}
export const makerRole = (resource: ResearchResource, id: string) => {
  const creator = normalizeGuid(resource.createdBy) === id, owner = normalizeGuid(resource.ownerId) === id;
  return creator && owner ? "Both" : owner ? "Current owner" : "Creator";
};
export function identityIssue(outcome?: IdentityOutcome): string | undefined {
  if (!outcome || outcome.status === "pending") return "Identity lookup pending";
  if (outcome.status === "failed") return `Identity lookup failed: ${outcome.error}`;
  if (outcome.status === "missing") return "Could not locate a current user; object type is unknown";
  if (outcome.user.enabled === false) return "Known disabled account - review required";
  const mail = outcome.user.mail?.trim();
  if (!mail) return "No reported mail address - no UPN fallback";
  if (!/^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/.test(mail)) return "Invalid reported mail address";
}
export function duplicateMailIds(groups: MakerAppearance[], results: IdentityResults): Set<string> {
  const addresses = new Map<string, string[]>();
  for (const group of groups) {
    const result = results.get(group.id);
    if (!group.owned.length || identityIssue(result) || result?.status !== "found") continue;
    const mail = result.user.mail?.trim().toLowerCase();
    if (!mail) continue;
    addresses.set(mail, [...(addresses.get(mail) ?? []), group.id]);
  }
  return new Set([...addresses.values()].filter((ids) => ids.length > 1).flat());
}
export function ownerIssue(group: MakerAppearance, results: IdentityResults, duplicates: Set<string>) {
  if (!group.owned.length) return "Not an outreach recipient (creator only)";
  return identityIssue(results.get(group.id)) ?? (duplicates.has(group.id) ? "Duplicate recipient address - review required" : undefined);
}
export async function resolveMakerIds(ids: string[], onResult: (id: string, outcome: IdentityOutcome) => void, cancelled: () => boolean) {
  const unique = [...new Set(ids.map(normalizeGuid).filter((id) => GUID.test(id)))];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, async () => {
    while (!cancelled()) {
      const id = unique[cursor++];
      if (!id) return;
      let outcome: IdentityOutcome;
      try {
        const result = await lookupUser(id);
        outcome = !result.ok ? { status: "failed", error: result.error } :
          result.data ? { status: "found", user: result.data } : { status: "missing" };
        if (outcome.status === "found" && normalizeGuid(outcome.user.id) !== id) {
          outcome = { status: "failed", error: "Directory response did not match the requested object GUID" };
        }
      } catch (error) {
        outcome = { status: "failed", error: error instanceof Error ? error.message : String(error) };
      }
      if (!cancelled()) onResult(id, outcome);
    }
  }));
}
export function identityExceptions(resources: ResearchResource[], groups: MakerAppearance[], results: IdentityResults) {
  const duplicates = duplicateMailIds(groups, results);
  return resources.flatMap((resource) => (["createdBy", "ownerId"] as const).flatMap((role) => {
    const raw = resource[role], id = normalizeGuid(raw);
    const reason = !raw.trim() ? "Missing identity ID" : !GUID.test(id) ? "Invalid identity ID" :
      identityIssue(results.get(id)) ?? (duplicates.has(id) ? "Duplicate recipient address - review required" : undefined);
    return reason ? [{
      Resource: resource.name, Type: resource.typeLabel, Environment: resource.environment,
      "Environment ID": resource.environmentId, "Resource ID": resource.id, "Reported identity ID": raw,
      Relationship: role === "createdBy" ? "Creator" : "Current owner", Reason: reason,
    }] : [];
  }));
}
export function exceptionCsv(rows: ReturnType<typeof identityExceptions>) {
  return rowsToCsv(rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, spreadsheetText(value)]))));
}
export function ownerRevision(group: MakerAppearance, user: UserRef, draft: OwnerDraft, views: ResearchViews): string {
  return JSON.stringify([group.id, user.displayName, user.mail?.trim(), draft.message, draft.signature,
    group.owned.map((resource) => [resource.key, configuredEmailColumns(resourceFamily(resource), views)
      .map((column) => [column.id, column.label, column.value(resource)])])]);
}
