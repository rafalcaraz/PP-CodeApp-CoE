import { beforeEach, expect, it, vi } from "vitest";
import { attestation } from "./attestation";
import { defaultOutreachTemplate } from "@ppcoe/attestation-contract/outreach";
const { list, get, update, execute } = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), update: vi.fn(), execute: vi.fn() }));
vi.mock("@microsoft/managed-apps/data", () => ({ getClient: () => ({ executeAsync: execute }) }));
vi.mock("../../generated/services/MicrosoftDataverseService", () => ({
  MicrosoftDataverseService: { ListRecords: list, GetItem: get, UpdateOnlyRecord: update },
}));
vi.mock("./attestationBatch", () => ({ updateAttestationBatch: vi.fn() }));
beforeEach(() => vi.resetAllMocks());
it("lists ordinary rows and follows native Dataverse continuation tokens", async () => {
  list.mockResolvedValueOnce({ success: true, data: { value: [],
    "@odata.nextLink": "https://example.crm.dynamics.com/api/data/v9.2/msftcsa_attestationcampaigns?$skiptoken=next" } })
    .mockResolvedValueOnce({ success: true, data: { value: [] } });
  expect(await attestation.campaigns()).toEqual([]);
  expect(list).toHaveBeenCalledTimes(2);
  expect(list.mock.calls[1][10]).toBe("next");
});
it("preserves wrapped Campaign ETags and forwards the exact conditional token, never a wildcard", async () => {
  const campaignId = "11111111-1111-4111-8111-111111111111";
  const actorId = "22222222-2222-4222-8222-222222222222";
  let saved: Record<string, unknown> = {
    msftcsa_attestationcampaignid: campaignId, msftcsa_phase: 937670001,
    msftcsa_emailtemplate: null, msftcsa_manualoutreach: null,
  };
  let etag = 'W/"51"';
  list.mockImplementation(async (table: string) => ({ success: true, data: { value: table === "systemusers" ? [{
    dynamicProperties: { systemuserid: actorId, azureactivedirectoryobjectid: actorId, fullname: "Synthetic admin",
      systemuserroles_association: [{ name: "Maker Attestation Administrator" }] },
  }] : [] } }));
  get.mockImplementation(async () => ({ success: true, data: { dynamicProperties: saved, "@odata.etag": etag } }));
  update.mockImplementation(async (_prefer: string, _accept: string, ifMatch: string, _table: string, _id: string,
    changes: Record<string, unknown>) => {
    expect(ifMatch).toBe(etag);
    saved = { ...saved, ...changes }; etag = 'W/"52"';
    return { success: true, data: {} };
  });
  const state = await attestation.loadOutreach(campaignId);
  expect(state.etag).toBe('W/"51"');
  const template = { ...defaultOutreachTemplate({ campaignId, title: "Synthetic", phase: "active" }),
    appUrl: `https://play.managedapps.cloud.microsoft/apps/${campaignId}` };
  const result = await attestation.saveOutreachTemplate(campaignId, template, state.etag);
  expect(result.template).toEqual(expect.objectContaining({ subject: template.subject }));
  expect(result.etag).toBe('W/"52"');
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][2]).toBe('W/"51"');
  expect(update.mock.calls[0][3]).toBe("msftcsa_attestationcampaigns");
});
it("missing native ETags block outreach without affecting ordinary reads or making updates", async () => {
  const campaignId = "11111111-1111-4111-8111-111111111111";
  list.mockImplementation(async (table: string) => ({ success: true, data: { value: table === "systemusers" ? [{
    systemuserid: campaignId, azureactivedirectoryobjectid: campaignId, fullname: "Synthetic admin",
    systemuserroles_association: [{ name: "Maker Attestation Administrator" }],
  }] : [] } }));
  get.mockResolvedValue({ success: true, data: { msftcsa_attestationcampaignid: campaignId, msftcsa_phase: 937670001 } });
  await expect(attestation.loadOutreach(campaignId)).rejects.toThrow("usable row ETag");
  expect(update).not.toHaveBeenCalled();
});
it("the actual generated connector serializes If-Match as a registered header without replacing the token", async () => {
  const { MicrosoftDataverseService } = await vi.importActual<typeof import("../../generated/services/MicrosoftDataverseService")>(
    "../../generated/services/MicrosoftDataverseService");
  const { default: dataSources } = await import("../../generated/dataSources");
  execute.mockResolvedValue({ success: true, data: {} });
  const id = "11111111-1111-4111-8111-111111111111", etag = 'W/"54321"';
  await MicrosoftDataverseService.UpdateOnlyRecord("", "application/json", etag, "msftcsa_attestationcampaigns", id,
    { msftcsa_manualoutreach: "{}" });
  expect(execute).toHaveBeenCalledWith(expect.objectContaining({
    connectorOperation: expect.objectContaining({ operationName: "UpdateOnlyRecord",
      parameters: expect.objectContaining({ "If-Match": etag }) }),
  }));
  expect(dataSources.commondataserviceforapps.apis.UpdateOnlyRecord.parameters).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "If-Match", in: "header", required: true }),
  ]));
});
it("propagates connector failures and rejects unsupported row and paging shapes", async () => {
  const failure = new Error("Synthetic connector failure");
  list.mockResolvedValueOnce({ success: false, error: failure });
  await expect(attestation.campaigns()).rejects.toBe(failure);
  for (const data of [{}, { value: [], "@odata.nextLink": "https://example.crm.dynamics.com/no-token" }]) {
    list.mockResolvedValueOnce({ success: true, data });
    await expect(attestation.campaigns()).rejects.toThrow();
  }
});
it("follows the observed native connector wrapper for 200/200/143 rows using the original scoped request", async () => {
  const campaignId = "11111111-1111-4111-8111-111111111111";
  const filter = `_msftcsa_campaign_value eq ${campaignId}`;
  const cookies = ['<cookie page="2" text="a&amp;b%26+quote=\'x\'" />', '<cookie page="3" />'];
  const row = (index: number) => ({
    dynamicProperties: {
      msftcsa_attestationitemid: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      _msftcsa_campaign_value: campaignId, msftcsa_campaigntitle: "Synthetic campaign",
      msftcsa_campaigninstructions: "", msftcsa_campaignphase: 937670001,
      msftcsa_resourceidentifier: `resource-${index}`, msftcsa_resourcename: `Resource ${index}`,
      msftcsa_resourcetype: "microsoft.copilotstudio/agents", msftcsa_environmentkey: campaignId,
      msftcsa_environmentname: "Synthetic environment", msftcsa_responsibleobjectkey: campaignId,
      msftcsa_cycle: 1, msftcsa_iscurrent: true,
    },
  });
  let offset = 0;
  for (const [page, length] of [200, 200, 143].entries()) {
    const start = offset; offset += length;
    const next = `api/data/v9.1/msftcsa_attestationitems?` + new URLSearchParams({ $filter: filter, $skiptoken: cookies[page] ?? "" });
    list.mockResolvedValueOnce({ success: true, data: { value: Array.from({ length }, (_, i) => row(start + i)),
      ...(page < 2 ? { "@odata.nextLink": "https://example.region.azure-apihub.net/apim/commondataserviceforapps/synthetic/nextLink?" +
        new URLSearchParams({ organization: "https://example.crm.dynamics.com", next }) } : {}) } });
  }
  expect(await attestation.track(campaignId)).toHaveLength(543);
  expect(list.mock.calls.map((call) => call[10])).toEqual([undefined, ...cookies]);
  expect(list.mock.calls.every((call) => call[0] === "msftcsa_attestationitems" && call[5] === filter)).toBe(true);
});
