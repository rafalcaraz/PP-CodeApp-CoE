import { attestation } from "../../shared/attestation";
export { attestation, friendlyResourceType };
import type { AttestationItemView, RetirementObservation } from "@ppcoe/attestation-contract";
import { friendlyResourceType, project, runRawQuery, where } from "../../data/inventory";

export async function loadMakerDraftAssignments(campaignId: string, ownerId: string, signal: AbortSignal) {
  const rows: AttestationItemView[] = [], seen = new Set<string>(), tokens = new Set<string>();
  let page: string | undefined;
  for (let count = 0; count < 1000; count++) {
    if (signal.aborted) throw new DOMException("Draft loading cancelled.", "AbortError");
    const result = await attestation.itemPage(campaignId, false, page, { ownerId });
    if (signal.aborted) throw new DOMException("Draft loading cancelled.", "AbortError");
    for (const row of result.rows) {
      if (row.campaignId !== campaignId || !row.isCurrent || row.ownerId?.toLowerCase() !== ownerId.toLowerCase() ||
        seen.has(row.itemId)) {
        throw new Error("Draft assignments changed or paging repeated. Refresh before preparing the email.");
      }
      seen.add(row.itemId); rows.push(row);
    }
    page = result.nextPage;
    if (!page) return rows;
    if (!result.rows.length || tokens.has(page)) throw new Error("Dataverse repeated an assignment page. No complete email draft was prepared.");
    tokens.add(page);
  }
  throw new Error("The maker exceeds the 1,000-page draft limit. No complete email draft was prepared.");
}

/** Check only captured IDs; inventory absence is never proof of deletion. */
export async function loadCampaignRetirements(campaignId: string, signal: AbortSignal, progress: (loaded: number) => void) {
  const rows: AttestationItemView[] = [], seen = new Set<string>(), tokens = new Set<string>();
  let page: string | undefined;
  for (let count = 0; count < 1000; count++) {
    if (signal.aborted) throw new DOMException("Retirement check cancelled.", "AbortError");
    const result = await attestation.itemPage(campaignId, false, page, { choice: "retire" });
    if (signal.aborted) throw new DOMException("Retirement check cancelled.", "AbortError");
    for (const row of result.rows) {
      if (row.campaignId !== campaignId || !row.isCurrent || row.choice !== "retire" || seen.has(row.itemId)) {
        throw new Error("Campaign assignments changed or paging repeated. Refresh before checking retirement outcomes.");
      }
      seen.add(row.itemId); rows.push(row);
    }
    progress(rows.length);
    page = result.nextPage;
    if (!page) return rows;
    if (!result.rows.length || tokens.has(page)) throw new Error("Dataverse repeated an assignment page. No full-campaign check was started.");
    tokens.add(page);
  }
  throw new Error("The campaign exceeds the 1,000-page check limit. Use an explicit filtered page instead; no full-campaign check was started.");
}

export async function checkRetirementInventory(items: AttestationItemView[], signal: AbortSignal, progress?: (checked: number, total: number) => void) {
  const results = new Map<string, Pick<RetirementObservation, "state" | "source" | "reason">>();
  const groups = new Map<string, AttestationItemView[]>();
  for (const item of items) {
    if (!item.isCurrent || item.choice !== "retire") throw new Error("Checks require current Retire assignments.");
    const key = JSON.stringify([item.environmentId, item.resourceType]);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const batches = [...groups.values()].flatMap((rows) =>
    Array.from({ length: Math.ceil(rows.length / 50) }, (_, index) => rows.slice(index * 50, (index + 1) * 50)));
  let next = 0, checked = 0;
  const literal = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
  async function worker() {
    while (next < batches.length && !signal.aborted) {
      const batch = batches[next++];
      const expectedIds = new Set(batch.map((item) => item.resourceId.toLowerCase()));
      const seen = new Set<string>(), tokens = new Set<string>();
      let token = "", loaded = 0, complete = false;
      for (let page = 0; page < 100 && !signal.aborted; page++) {
        const result = await runRawQuery([
          where("type", "==", [literal(batch[0].resourceType)]),
          where("properties.environmentId", "==", [literal(batch[0].environmentId)]),
          where("id", "in", batch.map((item) => literal(item.resourceId))),
          project(["id"]),
        ], { Top: 200, Skip: loaded, SkipToken: token }, { forceFresh: true });
        if (signal.aborted) break;
        if (!result.ok) break;
        let repeated = false;
        for (const row of result.data.items) {
          if (typeof row.id !== "string" || !expectedIds.has(row.id.toLowerCase()) || seen.has(row.id.toLowerCase())) { repeated = true; break; }
          seen.add(row.id.toLowerCase());
        }
        if (repeated || (result.data.skipToken && result.data.items.length === 0)) break;
        loaded += result.data.items.length;
        token = result.data.skipToken ?? "";
        if (!token) { complete = result.data.resultTruncated === "0"; break; }
        if (tokens.has(token)) break;
        tokens.add(token);
      }
      if (signal.aborted) return;
      for (const item of batch) results.set(item.itemId, {
        source: "power-platform-inventory",
        state: !complete ? "unable" : seen.has(item.resourceId.toLowerCase()) ? "still-present" : "not-found",
        reason: complete ? "complete-inventory" : "inventory-unavailable",
      });
      checked += batch.length; progress?.(checked, items.length);
    }
  }
  await Promise.all([worker(), worker()]);
  if (signal.aborted) throw new DOMException("Retirement check cancelled. Previously saved observations are unchanged.", "AbortError");
  return results;
}
