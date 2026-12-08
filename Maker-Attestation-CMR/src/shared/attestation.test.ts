import { beforeEach, expect, it, vi } from "vitest";
import { attestation } from "./attestation";

const { action } = vi.hoisted(() => ({ action: vi.fn() }));
vi.mock("../../generated/services/MicrosoftDataverseService", () => ({
  MicrosoftDataverseService: { PerformUnboundAction: action },
}));

beforeEach(() => vi.resetAllMocks());

it("uses the generated native unbound action and validates its response", async () => {
  action.mockResolvedValue({ success: true, data: { Response: JSON.stringify({ items: [], nextPage: null }) } });
  expect(await attestation.mine()).toEqual([]);
  expect(action).toHaveBeenCalledWith("msftcsa_Attestation", {
    Request: JSON.stringify({ operation: "mine", page: null }),
  });
});

it("propagates connector failures and rejects unsupported success-shaped results", async () => {
  const failure = new Error("Synthetic connector failure");
  action.mockResolvedValueOnce({ success: false, error: failure });
  await expect(attestation.mine()).rejects.toBe(failure);
  for (const data of [{}, { Response: "{}" }, { Response: "not-json" }]) {
    action.mockResolvedValueOnce({ success: true, data });
    await expect(attestation.mine()).rejects.toThrow();
  }
});
