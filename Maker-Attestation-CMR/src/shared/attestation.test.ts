import { beforeEach, expect, it, vi } from "vitest";
import { attestation } from "./attestation";
const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../../generated/services/MicrosoftDataverseService", () => ({
  MicrosoftDataverseService: { ListRecords: list },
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
