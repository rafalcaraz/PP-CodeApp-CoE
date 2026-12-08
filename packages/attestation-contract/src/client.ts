import {
  parseAttestationCampaignReceipt, parseAttestationCampaigns, parseAttestationIdentity, parseAttestationItems,
  parseAttestationReopenReceipt, parseAttestationStageReceipt,
  parseAttestationSubmission, parseAttestationSubmissionReceipt, parseCampaignSeed,
} from "./index.ts";
import type {
  AttestationCommand, AttestationItemView, AttestationSubmission, CampaignSeed,
} from "./index.ts";

export type AttestationTransport = (command: AttestationCommand) => Promise<unknown>;

async function collect<T>(
  read: (page: string | null) => Promise<{ rows: T[]; nextPage: string | null }>,
  key: (row: T) => string,
): Promise<T[]> {
  const rows = new Map<string, T>();
  const tokens = new Set<string>();
  let page: string | null = null;
  do {
    const result = await read(page);
    for (const row of result.rows) {
      const id = key(row);
      if (rows.has(id)) throw new Error("The attestation service repeated a row. Refresh before continuing.");
      rows.set(id, row);
    }
    page = result.nextPage;
    if (page && tokens.has(page)) throw new Error("The attestation service repeated a page token. Refresh before continuing.");
    if (page) tokens.add(page);
  } while (page);
  return [...rows.values()];
}

export function createAttestationClient(invoke: AttestationTransport) {
  return {
    async identity() {
      return parseAttestationIdentity(await invoke({ operation: "identity" }));
    },
    async mine(campaignId?: string): Promise<AttestationItemView[]> {
      return collect(async (page) => {
        const result = parseAttestationItems(await invoke({ operation: "mine", ...(campaignId ? { campaignId } : {}), page }));
        if (campaignId && result.items.some((item) => item.campaignId !== campaignId)) {
          throw new Error("The service returned a different campaign. No reviews were loaded.");
        }
        return { rows: result.items, nextPage: result.nextPage };
      }, (row) => row.itemId);
    },
    async campaigns() {
      return collect(async (page) => {
        const result = parseAttestationCampaigns(await invoke({ operation: "campaigns", page }));
        return { rows: result.campaigns, nextPage: result.nextPage };
      }, (row) => row.campaignId);
    },
    async track(campaignId: string): Promise<AttestationItemView[]> {
      return collect(async (page) => {
        const result = parseAttestationItems(await invoke({ operation: "track", campaignId, page }));
        if (result.items.some((item) => item.campaignId !== campaignId)) {
          throw new Error("The service returned a different campaign. Tracking was not confirmed.");
        }
        return { rows: result.items, nextPage: result.nextPage };
      }, (row) => row.itemId);
    },
    async create(seed: CampaignSeed, progress?: (staged: number, total: number) => void) {
      const parsed = parseCampaignSeed(seed);
      const { resources, ...campaign } = parsed;
      const receipt = parseAttestationCampaignReceipt(await invoke({
        operation: "begin", populationMode: "app-snapshot", campaign, expectedItems: resources.length,
      }));
      if (receipt.phase === "active") return receipt;
      if (receipt.phase !== "preparing") throw new Error("This campaign is no longer preparing and cannot accept assignments.");
      progress?.(0, resources.length);
      for (let offset = 0; offset < resources.length; offset += 200) {
        const batch = resources.slice(offset, offset + 200);
        const staged = parseAttestationStageReceipt(await invoke({
          operation: "stage", campaignId: receipt.campaignId, resources: batch,
        }));
        if (staged.campaignId !== receipt.campaignId) throw new Error("The service acknowledged a different campaign. Creation was not confirmed.");
        progress?.(offset + batch.length, resources.length);
      }
      const active = parseAttestationCampaignReceipt(await invoke({ operation: "activate", campaignId: receipt.campaignId }));
      if (active.campaignId !== receipt.campaignId || active.phase !== "active") {
        throw new Error("Campaign activation was not confirmed. Review the preparing campaign before retrying.");
      }
      return active;
    },
    async submit(submission: AttestationSubmission): Promise<AttestationItemView> {
      const parsed = parseAttestationSubmission(submission);
      const { item } = parseAttestationSubmissionReceipt(await invoke({ operation: "submit", submission: parsed }));
      if (item.itemId !== parsed.itemId || item.cycle !== parsed.cycle ||
        item.choice !== parsed.choice || item.comment !== parsed.comment || !item.submittedAt) {
        throw new Error("The service did not confirm the requested response. Refresh before editing it.");
      }
      return item;
    },
    async reopen(itemId: string) {
      return parseAttestationReopenReceipt(await invoke({ operation: "reopen", itemId }));
    },
    async close(campaignId: string) {
      const receipt = parseAttestationCampaignReceipt(await invoke({ operation: "close", campaignId }));
      if (receipt.campaignId !== campaignId || receipt.phase !== "closed") throw new Error("Campaign closure was not confirmed.");
      return receipt;
    },
  };
}
