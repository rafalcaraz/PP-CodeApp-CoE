import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AttestationItemView } from "@ppcoe/attestation-contract";
import { App } from "../../app/App";
import { campaignFromLocation } from "./model";

const { loadReviews, submitReview } = vi.hoisted(() => ({ loadReviews: vi.fn(), submitReview: vi.fn() }));
vi.mock("./data", () => ({ loadReviews, submitReview }));

function review(patch: Partial<AttestationItemView> = {}): AttestationItemView {
  return {
    itemId: "00000000-0000-0000-0000-000000000001",
    campaignId: "00000000-0000-0000-0000-000000000002",
    campaignTitle: "Synthetic review", instructions: "Review these synthetic resources.",
    resourceId: "synthetic-app", resourceName: "Synthetic app", resourceType: "microsoft.powerapps/canvasapps",
    environmentId: "00000000-0000-0000-0000-000000000003", environmentName: "Example environment",
    cycle: 1, isCurrent: true, choice: null, comment: "", submittedAt: null, campaignPhase: "active", ...patch,
  };
}
const accepted = () => review({ choice: "keep", comment: "Still needed.", submittedAt: "2026-01-01T10:00:00Z" });
const session = (items: AttestationItemView[]) => ({
  items, identity: {
    userId: "00000000-0000-0000-0000-000000000005",
    objectId: "00000000-0000-0000-0000-000000000006", displayName: "Example maker", canAdminister: false,
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  loadReviews.mockResolvedValue(session([review()]));
});

describe("maker reviews", () => {
  it("requires confirmation and lets an open-campaign response be edited from history", async () => {
    const user = userEvent.setup();
    submitReview.mockResolvedValue(accepted());
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Review Synthetic app" }));
    expect(screen.getByText("Signed in as Example maker. Only your assignments are shown.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /^Keep/ }));
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Still needed.");
    await user.click(screen.getByRole("button", { name: "Submit response" }));
    expect(submitReview).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Confirm submission" }));
    expect(await screen.findByText("Response recorded.")).toBeInTheDocument();
    expect(submitReview).toHaveBeenCalledWith(expect.objectContaining({
      schemaVersion: 1, itemId: review().itemId, cycle: 1, choice: "keep", comment: "Still needed.",
    }));
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Close resource review" }));
    await user.click(await screen.findByRole("tab", { name: "History (1)" }));
    expect(await screen.findByRole("button", { name: "View Synthetic app" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "View Synthetic app" }));
    expect(await screen.findByRole("radio", { name: /^Keep/ })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Still needed.");
    await user.click(screen.getByRole("radio", { name: /^Retire/ }));
    submitReview.mockResolvedValue({ ...accepted(), choice: "retire" });
    await user.click(screen.getByRole("button", { name: "Submit response" }));
    await user.click(await screen.findByRole("button", { name: "Confirm submission" }));
    await screen.findByText("Response recorded.");
    expect(submitReview).toHaveBeenLastCalledWith(expect.objectContaining({ itemId: review().itemId, choice: "retire" }));
  });

  it("preserves the exact response and request ID on an ambiguous failure and retry", async () => {
    const user = userEvent.setup();
    submitReview.mockRejectedValueOnce(new Error("Synthetic timeout")).mockResolvedValueOnce(accepted());
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Review Synthetic app" }));
    await user.click(screen.getByRole("radio", { name: /^Keep/ }));
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Still needed.");
    await user.click(screen.getByRole("button", { name: "Submit response" }));
    await user.click(await screen.findByRole("button", { name: "Confirm submission" }));
    expect(await screen.findByText("Synthetic timeout")).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: "Comment" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /^Retire/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Retry submission" }));
    await user.click(await screen.findByRole("button", { name: "Confirm submission" }));
    await screen.findByText("Response recorded.");
    expect(submitReview.mock.calls[0]?.[0]).toEqual(submitReview.mock.calls[1]?.[0]);
    expect(submitReview).toHaveBeenCalledTimes(2);
  });

  it("keeps historical cycles distinct from an explicitly reopened current review", async () => {
    const user = userEvent.setup();
    loadReviews.mockResolvedValue(session([
      { ...accepted(), isCurrent: false },
      review({ itemId: "00000000-0000-0000-0000-000000000004", cycle: 2 }),
    ]));
    render(<App />);
    expect(await screen.findByRole("tab", { name: "To review (1)" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "History (1)" }));
    await user.click(screen.getByRole("button", { name: "View Synthetic app" }));
    expect(screen.getByText("Previous cycle. Your accepted response is preserved.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit response" })).not.toBeInTheDocument();
  });

  it("surfaces read failures instead of showing an empty successful list and supports retry", async () => {
    const user = userEvent.setup();
    loadReviews.mockRejectedValueOnce(new Error("Synthetic access failure")).mockResolvedValueOnce(session([]));
    render(<App />);
    expect(await screen.findByText("Synthetic access failure")).toBeInTheDocument();
    expect(screen.queryByText("No resource reviews assigned")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No resource reviews assigned")).toBeInTheDocument();
    expect(loadReviews).toHaveBeenCalledTimes(2);
  });

  it("does not submit a closed campaign and narrows a valid campaign link without trusting it", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/?campaignId=${review().campaignId}`);
    loadReviews.mockResolvedValue(session([review({ campaignPhase: "closed" })]));
    render(<App />);
    await waitFor(() => expect(loadReviews).toHaveBeenCalledWith(review().campaignId));
    await user.click(await screen.findByRole("tab", { name: "History (1)" }));
    await user.click(screen.getByRole("button", { name: "View Synthetic app" }));
    expect(screen.getByText("This campaign is closed.")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(submitReview).not.toHaveBeenCalled();
  });

  it("rejects malformed campaign links rather than silently showing another scope", async () => {
    expect(campaignFromLocation({ search: "", hash: `#campaignId=${review().campaignId}` })).toBe(review().campaignId);
    window.history.replaceState(null, "", "/?campaignId=invalid");
    render(<App />);
    expect(await screen.findByText(/This campaign link is invalid/)).toBeInTheDocument();
    expect(loadReviews).not.toHaveBeenCalled();
  });
});
