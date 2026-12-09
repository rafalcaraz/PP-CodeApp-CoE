import { getClient } from "@microsoft/managed-apps/data";
import type { AttestationBatchUpdate } from "@ppcoe/attestation-contract/crud";
import dataSources from "../../generated/dataSources";

// The generated changeset descriptor omits its raw MIME body. Extend only
// that existing operation locally; keep the generated connector untouched.
export const batchDataSources = {
  ...dataSources,
  commondataserviceforapps: {
    ...dataSources.commondataserviceforapps,
    apis: {
      ...dataSources.commondataserviceforapps.apis,
      ExecuteChangeset: {
        ...dataSources.commondataserviceforapps.apis.ExecuteChangeset,
        parameters: [
          ...dataSources.commondataserviceforapps.apis.ExecuteChangeset.parameters,
          { name: "Content-Type", in: "header", required: true, type: "string" },
          { name: "Accept", in: "header", required: true, type: "string" },
          { name: "organization", in: "header", required: false, type: "string" },
          { name: "item", in: "body", required: true, type: "string" },
        ],
        responseInfo: {},
      },
    },
  },
} satisfies NonNullable<Parameters<typeof getClient>[0]>;

const client = getClient(batchDataSources);

export function attestationChangeset(updates: AttestationBatchUpdate[]) {
  if (!updates.length || updates.length > 50) throw new Error("A response batch must contain 1 to 50 reviews.");
  const batch = `batch_${crypto.randomUUID()}`, changeset = `changeset_${crypto.randomUUID()}`;
  const seen = new Set<string>();
  const lines = [`--${batch}`, `Content-Type: multipart/mixed;boundary=${changeset}`, ""];
  for (const [index, update] of updates.entries()) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(update.id) ||
      seen.has(update.id.toLowerCase()) || !/^W\/"\d+"$/.test(update.etag)) {
      throw new Error("The response batch has an invalid or repeated review identity or row version.");
    }
    seen.add(update.id.toLowerCase());
    lines.push(`--${changeset}`, "Content-Type: application/http", "Content-Transfer-Encoding: binary",
      `Content-ID: ${index + 1}`, "",
      `PATCH /api/data/v9.1/msftcsa_attestationitems(${update.id}) HTTP/1.1`,
      "Content-Type: application/json; charset=utf-8", `If-Match: ${update.etag}`, "",
      JSON.stringify(update.changes));
  }
  lines.push(`--${changeset}--`, `--${batch}--`, "");
  return { body: lines.join("\r\n"), contentType: `multipart/mixed;boundary=${batch}` };
}

export function verifyChangesetResponse(value: unknown, expected: number) {
  if (typeof value !== "string") throw new Error("Dataverse did not return a readable batch receipt. Saved responses must be rechecked.");
  const statuses = [...value.matchAll(/^HTTP\/\d(?:\.\d)?\s+(\d{3})[^\r\n]*\r?$/gm)].map((match) => Number(match[1]));
  const failed = statuses.find((status) => status < 200 || status >= 300);
  if (failed !== undefined) {
    throw new Error(`Dataverse rejected the response changeset (HTTP ${failed}). No partial success is assumed; saved responses are rechecked.`);
  }
  if (statuses.length !== expected) throw new Error("Dataverse returned an incomplete batch receipt. Saved responses must be rechecked.");
}

export async function updateAttestationBatch(updates: AttestationBatchUpdate[]) {
  const request = attestationChangeset(updates);
  const result = await client.executeAsync<Record<string, unknown>, string>({
    connectorOperation: {
      tableName: "commondataserviceforapps", operationName: "ExecuteChangeset",
      parameters: { "Content-Type": request.contentType, Accept: "multipart/mixed", item: request.body },
    },
  });
  if (!result.success) throw result.error ?? new Error("Dataverse did not accept the response batch.");
  verifyChangesetResponse(result.data, updates.length);
}
