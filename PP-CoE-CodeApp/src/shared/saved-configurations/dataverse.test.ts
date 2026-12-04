import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getAll: vi.fn(), create: vi.fn(), getContext: vi.fn() }));
vi.mock("../../generated/services/Msftcsa_savedconfigurationsService", () => ({
  Msftcsa_savedconfigurationsService: { getAll: mocks.getAll, create: mocks.create },
}));
vi.mock("@microsoft/power-apps/app", () => ({ getContext: mocks.getContext }));
import { configurationStore } from "./dataverse";
const tenantId = "00000000-0000-0000-0000-000000000001";
const userId = "00000000-0000-0000-0000-000000000002";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getContext.mockResolvedValue({ user: { tenantId, objectId: userId } });
});
describe("generated Dataverse configuration adapter", () => {
  it("uses authenticated host identity, server owner isolation and all continuation pages", async () => {
    mocks.getAll.mockResolvedValueOnce({ success: true, data: [], skipToken: "page2" })
      .mockResolvedValueOnce({ success: true, data: [] });
    expect(await configurationStore.list()).toEqual([]);
    expect(mocks.getAll).toHaveBeenNthCalledWith(1, expect.objectContaining({
      filter: `Microsoft.Dynamics.CRM.EqualUserId(PropertyName='ownerid') and msftcsa_targettenant eq '${tenantId}'`,
    }));
    expect(mocks.getAll).toHaveBeenNthCalledWith(2, expect.objectContaining({ skipToken: "page2" }));
    mocks.getContext.mockResolvedValueOnce({ user: {} });
    await expect(configurationStore.list()).rejects.toThrow("Authenticated host");
  });
  it("fails closed on operation failure and repeated continuation tokens", async () => {
    mocks.getAll.mockResolvedValueOnce({ success: false, error: new Error("Denied") });
    await expect(configurationStore.list()).rejects.toThrow("Denied");
    mocks.getAll.mockResolvedValue({ success: true, data: [], skipToken: "repeat" });
    await expect(configurationStore.list()).rejects.toThrow("repeated");
  });
  it("passes the deterministic primary key unchanged and verifies the committed record", async () => {
    mocks.create.mockResolvedValue({ success: true });
    mocks.getAll.mockImplementation(async () => ({ success: true, data: [mocks.create.mock.calls[0][0]] }));
    const saved = await configurationStore.save("table-view", "view", "View", { version: 1 });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      msftcsa_savedconfigurationid: saved.record.id, msftcsa_targettenant: tenantId, statecode: 0,
    }));
    expect(mocks.getAll).toHaveBeenCalledWith(expect.objectContaining({
      filter: `Microsoft.Dynamics.CRM.EqualUserId(PropertyName='ownerid') and msftcsa_savedconfigurationid eq ${saved.record.id}`,
    }));
    mocks.create.mockResolvedValueOnce({ success: false, error: new Error("Write denied") });
    mocks.getAll.mockResolvedValueOnce({ success: true, data: [] });
    await expect(configurationStore.save("table-view", "another", "View", {})).rejects.toThrow("Write denied");
  });
});
