import { beforeEach, expect, it, vi } from "vitest";
import type { getClient as getSdkClient } from "@microsoft/power-apps/data";
type DataSourcesInfo = Parameters<typeof getSdkClient>[0];
const { execute, getClient, getContext } = vi.hoisted(() => {
  const execute = vi.fn();
  return { execute, getClient: vi.fn().mockReturnValue({ executeAsync: execute }), getContext: vi.fn() };
});
vi.mock("@microsoft/power-apps/data", async () => {
  const { dataSourcesInfo } = await import("../../../.power/schemas/appschemas/dataSourcesInfo");
  let runtimeMetadata: DataSourcesInfo | undefined;
  getClient.mockImplementation((metadata: DataSourcesInfo) => {
    runtimeMetadata ??= metadata;
    return {
      executeAsync: (request: { dataverseRequest: { parameters: { tableName: string; operationName: string } } }) => {
        const { tableName, operationName } = request.dataverseRequest.parameters;
        if (!runtimeMetadata?.[tableName]?.apis[operationName]) {
          throw new Error(`Operation '${operationName}' not found in data source '${tableName}'.`);
        }
        return execute(request);
      },
    };
  });
  // Other generated services can initialize the SDK before attestation is used.
  getClient(dataSourcesInfo);
  return { getClient };
});
vi.mock("@microsoft/power-apps/app", () => ({ getContext }));
import { attestation, attestationTenantId } from "./data";
const identity = {
  userId: "11111111-1111-1111-1111-111111111111",
  objectId: "22222222-2222-2222-2222-222222222222", displayName: "Example maker", canAdminister: false,
};
beforeEach(() => { execute.mockReset(); getContext.mockReset(); });
it("uses the existing delegated source when another service initialized SDK metadata first", async () => {
  execute.mockResolvedValue({ success: true, data: { Response: JSON.stringify(identity) } });
  expect(await attestation.identity()).toEqual(identity);
  expect(execute).toHaveBeenCalledWith({
    dataverseRequest: { action: "customapi", parameters: {
      tableName: "msftcsa_savedconfigurations", operationName: "msftcsa_Attestation",
      body: { Request: '{"operation":"identity"}' },
    } },
  });
  expect(getClient.mock.calls[0][0]).toHaveProperty("msftcsa_savedconfigurations.apis.msftcsa_Attestation", {
    path: "/api/data/v9.2/msftcsa_Attestation", method: "POST",
    parameters: [{ name: "Request", in: "body", required: true, type: "string" }],
    responseInfo: { "200": { type: "object" } },
  });
});
it("surfaces missing backend, malformed responses and missing host tenant without fallback", async () => {
  execute.mockResolvedValueOnce({ success: false, error: new Error("Synthetic backend unavailable") });
  await expect(attestation.identity()).rejects.toThrow("Synthetic backend unavailable");
  execute.mockResolvedValueOnce({ success: true, data: {} });
  await expect(attestation.identity()).rejects.toThrow("unsupported attestation response");
  getContext.mockResolvedValueOnce({ user: {} });
  await expect(attestationTenantId()).rejects.toThrow("signed-in tenant");
});
