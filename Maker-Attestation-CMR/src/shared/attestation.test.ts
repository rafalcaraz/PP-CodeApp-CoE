import { beforeEach, expect, it, vi } from "vitest";
import { attestation } from "./attestation";
const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../../generated/services/MicrosoftDataverseService", () => ({
  MicrosoftDataverseService: { ListRecords: list },
}));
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
