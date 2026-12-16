import { attestationContinuation, createAttestationRowsClient } from "@ppcoe/attestation-contract/crud";
import { MicrosoftDataverseService } from "../../generated/services/MicrosoftDataverseService";
import { updateAttestationBatch } from "./attestationBatch";
import { outreachEtag } from "@ppcoe/attestation-contract/outreach";

function accepted<T>(result: { success: boolean; data: T; error?: unknown }): T {
  if (!result.success) throw result.error ?? new Error("Dataverse did not accept the attestation request.");
  return result.data;
}
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dataverse returned an invalid row.");
  const outer = value as Record<string, unknown>;
  if (outer.dynamicProperties !== undefined) {
    const inner = row(outer.dynamicProperties);
    return { ...inner, ...(outer["@odata.etag"] !== undefined ? { "@odata.etag": outer["@odata.etag"] } : {}) };
  }
  return { ...outer };
}
export const attestation = createAttestationRowsClient({
  async list(table, options) {
    if (options.apply) throw new Error("Grouped campaign administration is available in the CoE console, not this connector transport.");
    const result = accepted(await MicrosoftDataverseService.ListRecords(
      table, "odata.maxpagesize=200", "application/json", false, options.select?.join(","),
      options.filter, options.orderBy?.join(","), options.expand?.join(","), undefined, options.top, options.page,
    ));
    if (!Array.isArray(result.value)) throw new Error("Dataverse did not return attestation rows.");
    const rows = result.value.map(row);
    const next = result["@odata.nextLink"];
    const nextPage = attestationContinuation(next, table, options);
    return { rows, nextPage: nextPage ?? undefined };
  },
  async get(table, id) { return row(accepted(await MicrosoftDataverseService.GetItem("", "application/json", table, id))); },
  async create(table, value) { accepted(await MicrosoftDataverseService.CreateRecord("", "application/json", table, value)); },
  async update(table, id, changes) {
    accepted(await MicrosoftDataverseService.UpdateOnlyRecord("", "application/json", "*", table, id, changes));
  },
  async updateConditional(table, id, changes, etag) {
    accepted(await MicrosoftDataverseService.UpdateOnlyRecord("", "application/json", outreachEtag(etag), table, id, changes));
  },
  async updateBatch(table, updates) {
    if (table !== "msftcsa_attestationitems") throw new Error("Bulk responses can update attestation items only.");
    await updateAttestationBatch(updates);
  },
});
