import { beforeEach, expect, it, vi } from "vitest";
const { execute, getClient, getContext } = vi.hoisted(() => {
  const execute = vi.fn();
  return { execute, getClient: vi.fn().mockReturnValue({ executeAsync: execute }), getContext: vi.fn() };
});
vi.mock("@microsoft/power-apps/data", () => ({ getClient }));
vi.mock("@microsoft/power-apps/app", () => ({ getContext }));
import { attestation, attestationTenantId } from "./data";
const identity = {
  userId: "11111111-1111-1111-1111-111111111111",
  objectId: "22222222-2222-2222-2222-222222222222", displayName: "Example maker", canAdminister: false,
};
beforeEach(() => { execute.mockReset(); getContext.mockReset(); });
it("uses native delegated customapi on the existing Dataverse source without a new connector", async () => {
  execute.mockResolvedValue({ success: true, data: { Response: JSON.stringify(identity) } });
  expect(await attestation.identity()).toEqual(identity);
  expect(execute).toHaveBeenCalledWith({
    dataverseRequest: { action: "customapi", parameters: {
      tableName: "msftcsa_savedconfigurations", operationName: "msftcsa_Attestation",
      body: { Request: '{"operation":"identity"}' },
    } },
  });
  expect(getClient.mock.calls[0][0]).toHaveProperty("msftcsa_savedconfigurations.apis.msftcsa_Attestation");
});
it("surfaces missing backend, malformed responses and missing host tenant without fallback", async () => {
  execute.mockResolvedValueOnce({ success: false, error: new Error("Synthetic backend unavailable") });
  await expect(attestation.identity()).rejects.toThrow("Synthetic backend unavailable");
  execute.mockResolvedValueOnce({ success: true, data: {} });
  await expect(attestation.identity()).rejects.toThrow("unsupported attestation response");
  getContext.mockResolvedValueOnce({ user: {} });
  await expect(attestationTenantId()).rejects.toThrow("signed-in tenant");
});
