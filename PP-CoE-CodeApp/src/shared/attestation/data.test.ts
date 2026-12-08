import { beforeEach, expect, it, vi } from "vitest";
const { list, update, get, create, getContext } = vi.hoisted(() => ({
  list: vi.fn(), update: vi.fn(), get: vi.fn(), create: vi.fn(), getContext: vi.fn(),
}));
vi.mock("@microsoft/power-apps/data", () => ({
  getClient: () => ({ retrieveMultipleRecordsAsync: list, retrieveRecordAsync: get,
    createRecordAsync: create, updateRecordAsync: update }),
}));
vi.mock("@microsoft/power-apps/app", () => ({ getContext }));
import { attestation, attestationTenantId } from "./data";
beforeEach(() => vi.resetAllMocks());
it("reads campaigns through normal delegated Dataverse row operations", async () => {
  list.mockResolvedValue({ success: true, data: [] });
  expect(await attestation.campaigns()).toEqual([]);
  expect(list).toHaveBeenCalledWith("msftcsa_attestationcampaigns", expect.objectContaining({ maxPageSize: 200 }));
});
it("surfaces connector failures, invalid row collections and missing host tenant", async () => {
  list.mockResolvedValueOnce({ success: false, error: new Error("Synthetic backend unavailable") });
  await expect(attestation.campaigns()).rejects.toThrow("Synthetic backend unavailable");
  list.mockResolvedValueOnce({ success: true, data: {} });
  await expect(attestation.campaigns()).rejects.toThrow("did not return attestation rows");
  getContext.mockResolvedValueOnce({ user: {} });
  await expect(attestationTenantId()).rejects.toThrow("signed-in tenant");
});
