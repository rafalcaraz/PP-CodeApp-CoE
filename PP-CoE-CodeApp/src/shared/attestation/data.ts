import { getClient } from "@microsoft/power-apps/data";
import { getContext } from "@microsoft/power-apps/app";
import { createAttestationClient } from "@ppcoe/attestation-contract/client";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";

const source = "msftcsa_savedconfigurations";
const operation = "msftcsa_Attestation";
const metadata: Parameters<typeof getClient>[0] = dataSourcesInfo;
// The SDK retains the first client's source metadata. Extend the shared source
// in place so this API is also visible after another service initialized it.
metadata[source].apis[operation] = {
  path: `/api/data/v9.2/${operation}`, method: "POST",
  parameters: [{ name: "Request", in: "body", required: true, type: "string" }],
  responseInfo: { "200": { type: "object" } },
};
const client = getClient(metadata);

export async function attestationTenantId(): Promise<string> {
  const { user } = await getContext();
  if (!user.tenantId) throw new Error("The Power Apps host did not report the signed-in tenant. No campaign was created.");
  return user.tenantId;
}

// SDK 1.6 customapi uses the app's existing Dataverse environment and delegated
// identity. This adds no connector, table registration or mandatory solution dependency.
export const attestation = createAttestationClient(async (command) => {
  const result = await client.executeAsync<{ Request: string }, { Response: string }>({
    dataverseRequest: {
      action: "customapi", parameters: { tableName: source, operationName: operation, body: { Request: JSON.stringify(command) } },
    },
  });
  if (!result.success) throw result.error ?? new Error("Dataverse did not accept the attestation request.");
  if (typeof result.data?.Response !== "string") throw new Error("Dataverse returned an unsupported attestation response.");
  const response: unknown = JSON.parse(result.data.Response);
  return response;
});
