import { beforeEach, expect, it, vi } from "vitest";
import { defaultOutreachTemplate } from "@ppcoe/attestation-contract/outreach";
const { list, update, get, create, remove, getContext } = vi.hoisted(() => ({
  list: vi.fn(), update: vi.fn(), get: vi.fn(), create: vi.fn(), remove: vi.fn(), getContext: vi.fn(),
}));
vi.mock("@microsoft/power-apps/data", () => ({
  getClient: () => ({ retrieveMultipleRecordsAsync: list, retrieveRecordAsync: get,
    createRecordAsync: create, updateRecordAsync: update, deleteRecordAsync: remove }),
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
it("passes typed current-cycle grouped reads through the actual SDK apply option, not a custom operation", async () => {
  const campaignId = "11111111-1111-4111-8111-111111111111";
  list.mockResolvedValue({ success: true, data: [] });
  expect(await attestation.groups(campaignId)).toEqual([]);
  expect(list).toHaveBeenCalledWith("msftcsa_attestationitems", expect.objectContaining({
    apply: expect.stringContaining(`filter(msftcsa_iscurrent eq true and _msftcsa_campaign_value eq ${campaignId})/groupby((msftcsa_responsibleobjectkey`), maxPageSize: 200,
  }));
});
it("prefers an SDK-provided token while keeping an opaque cookie and original apply across pages", async () => {
  const cookie = '<cookie text="a&amp;b%2526+quoted" />';
  list.mockResolvedValueOnce({ success: true, data: [], skipToken: cookie, nextLink: "not-an-accepted-link" })
    .mockResolvedValueOnce({ success: true, data: [] });
  expect(await attestation.groups("11111111-1111-4111-8111-111111111111")).toEqual([]);
  expect(list.mock.calls[1][1].skipToken).toBe(cookie);
  expect(list.mock.calls[1][1].apply).toBe(list.mock.calls[0][1].apply);
});
it("fails closed for conditional outreach saves because the native-table SDK cannot carry If-Match", async () => {
  const campaignId = "11111111-1111-4111-8111-111111111111";
  list.mockImplementation(async (table: string) => ({ success: true, data: table === "systemusers" ? [{
    systemuserid: campaignId, azureactivedirectoryobjectid: campaignId, fullname: "Synthetic admin",
    systemuserroles_association: [{ name: "Maker Attestation Administrator" }],
  }] : [] }));
  get.mockResolvedValue({ success: true, data: { msftcsa_attestationcampaignid: campaignId,
    msftcsa_phase: 937670001, "@odata.etag": 'W/"51"' } });
  const state = await attestation.loadOutreach(campaignId);
  const template = { ...defaultOutreachTemplate({ campaignId, title: "Synthetic", phase: "active" }),
    appUrl: `https://play.managedapps.cloud.microsoft/apps/${campaignId}` };
  await expect(attestation.saveOutreachTemplate(campaignId, template, state.etag)).rejects.toThrow("Use native CMR Administration");
  expect(update).not.toHaveBeenCalled();
});
