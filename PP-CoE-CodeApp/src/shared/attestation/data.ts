import { getClient } from "@microsoft/power-apps/data";
import { getContext } from "@microsoft/power-apps/app";
import { attestationContinuation, createAttestationRowsClient } from "@ppcoe/attestation-contract/crud";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";

const client = getClient(dataSourcesInfo);
function accepted<T>(result: { success: boolean; data: T; error?: unknown }): T {
  if (!result.success) throw result.error ?? new Error("Dataverse did not accept the attestation request.");
  return result.data;
}

export async function attestationTenantId(): Promise<string> {
  const { user } = await getContext();
  if (!user.tenantId) throw new Error("The Power Apps host did not report the signed-in tenant. No campaign was created.");
  return user.tenantId;
}

export const attestation = createAttestationRowsClient({
  async list(table, options) {
    const result = await client.retrieveMultipleRecordsAsync<Record<string, unknown>>(table, {
      filter: options.filter, expand: options.expand, skipToken: options.page, maxPageSize: 200,
      apply: options.apply, orderBy: options.orderBy,
      select: options.select, top: options.top,
    });
    const rows = accepted(result);
    if (!Array.isArray(rows)) throw new Error("Dataverse did not return attestation rows.");
    const nextPage = result.skipToken || attestationContinuation(result.nextLink, table, options);
    return { rows, nextPage: nextPage ?? undefined };
  },
  async get(table, id) { return accepted(await client.retrieveRecordAsync<Record<string, unknown>>(table, id)); },
  async create(table, row) { accepted(await client.createRecordAsync(table, row)); },
  async update(table, id, changes) { accepted(await client.updateRecordAsync(table, id, changes)); },
  async updateConditional() {
    // The native-table SDK currently exposes no If-Match header on updateRecordAsync.
    throw new Error("Conditional Campaign writes are unavailable in this CoE transport. Use native CMR Administration; no unguarded outreach update was attempted.");
  },
  async delete(table, id) { accepted(await client.deleteRecordAsync(table, id)); },
});
