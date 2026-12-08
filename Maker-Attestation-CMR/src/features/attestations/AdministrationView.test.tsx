import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AttestationCampaignView, AttestationItemView } from "@ppcoe/attestation-contract";
const { loadReviews, submitReview, loadCampaigns, loadCampaignItems, reopenReview, closeCampaign } = vi.hoisted(() => ({
  loadReviews: vi.fn(), submitReview: vi.fn(), loadCampaigns: vi.fn(), loadCampaignItems: vi.fn(),
  reopenReview: vi.fn(), closeCampaign: vi.fn(),
}));
vi.mock("./data", () => ({ loadReviews, submitReview, loadCampaigns, loadCampaignItems, reopenReview, closeCampaign }));
import { App } from "../../app/App";
const campaignId = "11111111-1111-1111-1111-111111111111";
const itemId = "22222222-2222-2222-2222-222222222222";
const ownerId = "33333333-3333-3333-3333-333333333333";
const nextId = "44444444-4444-4444-4444-444444444444";
const campaign: AttestationCampaignView = {
  campaignId, title: "Synthetic campaign", phase: "active", populationMode: "app-snapshot",
  capturedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z", expectedItems: 2,
  scopeJson: '{"kind":"all"}', queryText: "resources | project name",
};
const item: AttestationItemView = {
  itemId, campaignId, campaignTitle: campaign.title, instructions: "", cycle: 2, isCurrent: true,
  resourceId: "synthetic-app", resourceName: "Synthetic app", resourceType: "microsoft.powerapps/canvasapps",
  environmentId: nextId, environmentName: "Example environment", ownerId, choice: "keep", comment: "Still needed.",
  submittedAt: "2026-01-01T00:00:00Z", campaignPhase: "active",
};
const identity = { userId: itemId, objectId: ownerId, displayName: "Example administrator", canAdminister: true };
beforeEach(() => {
  vi.resetAllMocks();
  loadReviews.mockResolvedValue({ identity, items: [] });
  loadCampaigns.mockResolvedValue([campaign]);
  loadCampaignItems.mockResolvedValue([item,
    { ...item, itemId: nextId, resourceId: "another-app", resourceName: "Another app", cycle: 1, choice: null, submittedAt: null },
    { ...item, itemId: ownerId, cycle: 1, isCurrent: false, choice: "retire" }]);
  reopenReview.mockResolvedValue({ itemId: nextId, cycle: 3 });
  closeCampaign.mockResolvedValue({ campaignId, phase: "closed" });
});
it("opens the administrator experience in the same app, counts only current responses, and retains My reviews", async () => {
  const user = userEvent.setup(); render(<App />);
  expect(await screen.findByRole("heading", { name: "Attestation administration" })).toBeInTheDocument();
  expect(await screen.findByText("1 of 2 current assignments have a response; 1 have no response.")).toBeInTheDocument();
  expect(screen.getByText("1 Keep, 0 Retire, 0 Not mine. Previous cycles do not inflate these totals.")).toBeInTheDocument();
  await user.selectOptions(screen.getByRole("combobox", { name: "Response" }), "pending");
  const table = screen.getByRole("table", { name: "Campaign response tracking" });
  expect(within(table).getByText("Another app")).toBeInTheDocument();
  expect(within(table).queryByText("Synthetic app")).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "My reviews" }));
  expect(await screen.findByText("No resource reviews assigned")).toBeInTheDocument();
});
it("does not render administration or request campaign data for an ordinary maker", async () => {
  loadReviews.mockResolvedValueOnce({ identity: { ...identity, canAdminister: false }, items: [] });
  render(<App />);
  expect(await screen.findByText("No resource reviews assigned")).toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Administration" })).not.toBeInTheDocument();
  expect(loadCampaigns).not.toHaveBeenCalled();
  expect(loadCampaignItems).not.toHaveBeenCalled();
});
it("reopens only after explicit confirmation and preserves the previous response", async () => {
  const user = userEvent.setup(); render(<App />);
  await user.click(await screen.findByRole("button", { name: "Reopen Synthetic app cycle 2" }));
  expect(reopenReview).not.toHaveBeenCalled();
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Create new cycle" }));
  expect(await screen.findByText(/Response cycle 3 created/)).toBeInTheDocument();
  expect(reopenReview).toHaveBeenCalledWith(itemId);
  await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument());
});
it("shows administrative permission failures instead of claiming the campaign closed", async () => {
  closeCampaign.mockRejectedValueOnce(new Error("Synthetic administrator access revoked"));
  const user = userEvent.setup(); render(<App />);
  await screen.findByText("1 of 2 current assignments have a response; 1 have no response.");
  await user.click(screen.getByRole("button", { name: "Close campaign" }));
  expect(closeCampaign).not.toHaveBeenCalled();
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close campaign" }));
  expect(await screen.findByText("Synthetic administrator access revoked")).toBeInTheDocument();
  expect(screen.queryByText(/Campaign closed\. Accepted/)).not.toBeInTheDocument();
});
