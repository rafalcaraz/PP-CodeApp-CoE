import { beforeEach, expect, it, vi } from "vitest";
import { loadCampaigns, loadReviews, submitReview, submitReviews } from "./data";

const { getUser, identity, mine, submit, campaigns, checkSchema, submitMany } = vi.hoisted(() => ({
  getUser: vi.fn(), identity: vi.fn(), mine: vi.fn(), submit: vi.fn(), campaigns: vi.fn(), checkSchema: vi.fn(), submitMany: vi.fn(),
}));
vi.mock("@microsoft/managed-apps/auth", () => ({ getUser }));
vi.mock("../../shared/attestation", () => ({ attestation: { identity, mine, submit, campaigns, checkSchema, submitMany } }));
const objectId = "00000000-0000-0000-0000-000000000001";
const tenantId = "00000000-0000-0000-0000-000000000002";
const userId = "00000000-0000-0000-0000-000000000003";
const submission = { schemaVersion: 1 as const, requestId: tenantId, itemId: userId, cycle: 1,
  choice: "keep" as const, comment: "" };

beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ fullName: "Example maker", objectId, tenantId });
  identity.mockResolvedValue({ userId, objectId, displayName: "Example maker", canAdminister: false });
  mine.mockResolvedValue([]);
  checkSchema.mockResolvedValue(undefined);
});

it("detects the native signed-in user and loads only the server's mine operation without a supplied user filter", async () => {
  expect(await loadReviews(userId)).toEqual({ identity: { userId, objectId, displayName: "Example maker", canAdminister: false }, items: [] });
  expect(getUser).toHaveBeenCalledTimes(1);
  expect(identity).toHaveBeenCalledTimes(1);
  expect(mine).toHaveBeenCalledWith(userId);
  expect(checkSchema).toHaveBeenCalledWith(false);
  expect(identity.mock.invocationCallOrder[0]).toBeLessThan(mine.mock.invocationCallOrder[0]!);
});
it("rechecks the host/connection identity once before the true bulk data path", async () => {
  submitMany.mockResolvedValue({ saved: [], failed: [], notSent: [], warnings: [], cancelled: false });
  await submitReviews([]);
  expect(submitMany).toHaveBeenCalledWith([], {});
  expect(identity).toHaveBeenCalledOnce();
  identity.mockResolvedValueOnce({ userId, objectId: tenantId, canAdminister: false });
  await expect(submitReviews([])).rejects.toThrow("not using your signed-in account");
  expect(submitMany).toHaveBeenCalledTimes(1);
});

it("fails closed when the host identity is missing or the Dataverse connection belongs to another account", async () => {
  for (const host of [
    { fullName: "", objectId: "", tenantId },
    { fullName: "Example maker", objectId, tenantId: "" },
    { fullName: "Another account", objectId: userId, tenantId },
  ]) {
    getUser.mockResolvedValueOnce(host);
    await expect(loadReviews()).rejects.toThrow(/signed-in account/);
  }
  expect(mine).not.toHaveBeenCalled();
});

it("rechecks the connection identity before a write and does not fall back after identity errors", async () => {
  identity.mockRejectedValueOnce(new Error("Synthetic identity lookup failed"));
  await expect(submitReview(submission)).rejects.toThrow("Synthetic identity lookup failed");
  identity.mockResolvedValueOnce({ userId, objectId: tenantId, displayName: "Another account" });
  await expect(submitReview(submission)).rejects.toThrow(/not using your signed-in account/);
  expect(submit).not.toHaveBeenCalled();
});

it("refuses a response containing another user's assignments or an unverified owner", async () => {
  for (const ownerId of [undefined, userId]) {
    mine.mockResolvedValueOnce([{ ownerId }]);
    await expect(loadReviews()).rejects.toThrow(/do not match your signed-in account/);
  }
});

it("uses the verified backend capability for administrative reads, not the user name", async () => {
  await expect(loadCampaigns()).rejects.toThrow("administrator permissions");
  expect(campaigns).not.toHaveBeenCalled();
  identity.mockResolvedValueOnce({ userId, objectId, displayName: "Example maker", canAdminister: true });
  campaigns.mockResolvedValueOnce([]);
  expect(await loadCampaigns()).toEqual([]);
  expect(campaigns).toHaveBeenCalledTimes(1);
});
