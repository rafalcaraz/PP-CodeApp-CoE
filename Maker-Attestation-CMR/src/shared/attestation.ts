import { createAttestationRowsClient } from "@ppcoe/attestation-contract/crud";
import { MicrosoftDataverseService } from "../../generated/services/MicrosoftDataverseService";

function accepted<T>(result: { success: boolean; data: T; error?: unknown }): T {
  if (!result.success) throw result.error ?? new Error("Dataverse did not accept the attestation request.");
  return result.data;
}
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dataverse returned an invalid row.");
  return { ...value };
}
export const attestation = createAttestationRowsClient({
  async list(table, options) {
    const result = accepted(await MicrosoftDataverseService.ListRecords(
      table, "odata.maxpagesize=200", "application/json", false, undefined,
      options.filter, undefined, options.expand?.join(","), undefined, undefined, options.page,
    ));
    if (!Array.isArray(result.value)) throw new Error("Dataverse did not return attestation rows.");
    const rows = result.value.map((value) => row(value.dynamicProperties ?? value));
    const next = result["@odata.nextLink"];
    const nextPage = next ? new URL(next).searchParams.get("$skiptoken") : undefined;
    if (next && !nextPage) throw new Error("Dataverse returned an unsupported continuation link.");
    return { rows, nextPage: nextPage ?? undefined };
  },
  async get(table, id) { return accepted(await MicrosoftDataverseService.GetItem("", "application/json", table, id)); },
  async create(table, value) { accepted(await MicrosoftDataverseService.CreateRecord("", "application/json", table, value)); },
  async update(table, id, changes) {
    accepted(await MicrosoftDataverseService.UpdateOnlyRecord("", "application/json", "*", table, id, changes));
  },
});
