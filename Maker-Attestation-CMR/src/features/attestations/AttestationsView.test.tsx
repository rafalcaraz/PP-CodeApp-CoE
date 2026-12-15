import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AttestationItemView } from "@ppcoe/attestation-contract";
import { App } from "../../app/App";
import { campaignFromLocation } from "./model";

const { loadReviews, submitReview, submitReviews } = vi.hoisted(() => ({ loadReviews: vi.fn(), submitReview: vi.fn(), submitReviews: vi.fn() }));
vi.mock("./data", () => ({ loadReviews, submitReview, submitReviews }));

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
const rows = (count: number) => Array.from({ length: count }, (_, index) => review({
  itemId: `60000000-0000-4000-8000-${String(index).padStart(12, "0")}`, resourceId: `resource-${index}`, resourceName: `Resource ${index}`,
}));
function bulkSaved(entries: Parameters<typeof submitReviews>[0]) {
  return entries.map((entry: { before: AttestationItemView; submission: { choice: "keep"; comment: string; requestId: string } }) => ({
    ...entry.before, choice: entry.submission.choice, comment: entry.submission.comment,
    submittedAt: "2026-12-08T10:00:00Z", responseKey: entry.submission.requestId, responseRevision: entry.submission.requestId,
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  loadReviews.mockResolvedValue(session([review()]));
});

describe("maker reviews", () => {
  it("groups every supported resource type under Agents, Apps, Flows or Power Pages", async () => {
    const types: AttestationItemView["resourceType"][] = [
      "microsoft.powerapps/canvasapps", "microsoft.powerapps/modeldrivenapps", "microsoft.powerapps/codeapps",
      "microsoft.powerapps/apps", "microsoft.powerautomate/cloudflows", "microsoft.powerautomate/agentflows",
      "microsoft.powerautomate/m365agentflows", "microsoft.copilotstudio/agents", "microsoft.powerpages/sites",
    ];
    loadReviews.mockResolvedValue(session(rows(types.length).map((item, index) => ({ ...item, resourceType: types[index] }))));
    const user = userEvent.setup(); render(<App />);
    const filter = await screen.findByRole("combobox", { name: "Resource type" });
    expect(filter).toHaveValue("all");
    const names = () => screen.getAllByRole("button", { name: /^Review Resource/ }).map((button) => button.getAttribute("aria-label"));
    expect(names()).toHaveLength(9);
    for (const [group, indices] of [
      ["Agents", [7]], ["Apps", [0, 1, 2, 3]], ["Flows", [4, 5, 6]], ["Power Pages", [8]],
    ] as const) {
      await user.selectOptions(filter, group);
      expect(names()).toEqual(indices.map((index) => `Review Resource ${index}`));
    }
    await user.selectOptions(filter, "All types");
    expect(names()).toHaveLength(9);
    expect(loadReviews).toHaveBeenCalledTimes(1);
  });

  it("resets the page and selection when the type changes and bulk-selects only that type across pages", async () => {
    const data = rows(32).map((item, index) => index < 30 ? item : {
      ...item, resourceType: "microsoft.powerautomate/cloudflows" as const,
    });
    loadReviews.mockResolvedValue(session(data));
    submitReviews.mockImplementation(async (entries) => ({ saved: bulkSaved(entries), failed: [], notSent: [], warnings: [], cancelled: false }));
    const user = userEvent.setup(); render(<App />);
    await user.click(await screen.findByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Resource 31 in Example environment, cycle 1" }));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Resource type" }), "Apps");
    expect(screen.getByText("0 selected")).toBeInTheDocument();
    expect(screen.getByText(/30 matching reviews · Page 1 of 2/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review Resource 0" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bulk Keep" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Select all 30 matching current reviews" }));
    await user.click(screen.getByRole("button", { name: "Bulk Keep" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Apply Keep to 30 reviews" }));
    await dialog.findByText(/30\/30 confirmed saved/);
    expect(submitReviews.mock.calls[0][0].map((entry: { before: AttestationItemView }) => entry.before)).toEqual(data.slice(0, 30));
  });

  it("combines type, search and date filters in both tabs and explains a filtered empty result", async () => {
    const data = rows(6).map((item, index) => ({
      ...item, resourceName: index === 5 ? "Beta" : `Alpha ${index}`, targetDate: index === 2 ? "2999-01-01" : "2000-01-01",
      resourceType: index === 0 || index === 4 ? "microsoft.powerapps/canvasapps" as const : "microsoft.powerautomate/cloudflows" as const,
      choice: index === 3 || index === 4 ? "keep" as const : null,
    }));
    loadReviews.mockResolvedValue(session(data));
    const user = userEvent.setup(); render(<App />);
    const filter = await screen.findByRole("combobox", { name: "Resource type" });
    await user.selectOptions(filter, "Flows");
    await user.type(screen.getByRole("textbox", { name: "Find a resource" }), "Alpha");
    await user.selectOptions(screen.getByRole("combobox", { name: "Target date" }), "Past target date");
    expect(screen.getByRole("button", { name: "Review Alpha 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review Alpha 0" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review Alpha 2" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review Beta" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "History (2)" }));
    expect(screen.getByRole("button", { name: "View Alpha 3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View Alpha 4" })).not.toBeInTheDocument();
    await user.selectOptions(filter, "Apps");
    expect(screen.getByRole("button", { name: "View Alpha 4" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "To review (4)" }));
    await user.selectOptions(filter, "Agents");
    expect(screen.getByText("No matching resources")).toBeInTheDocument();
    expect(screen.getByText("Try another resource type or target date, or change your search.")).toBeInTheDocument();
    expect(screen.queryByText("You are up to date")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bulk Keep" })).toBeDisabled();
    expect(loadReviews).toHaveBeenCalledTimes(1);
    expect(submitReviews).not.toHaveBeenCalled();
  });

  it("opens a separate resource destination without selecting a review, submitting or losing its draft", async () => {
    loadReviews.mockResolvedValue(session([review({ resourceId: "11111111-1111-4111-8111-111111111111" })]));
    const user = userEvent.setup(); render(<App />);
    const link = await screen.findByRole("link", { name: /Open in Power Apps: Synthetic app/ });
    expect(link).toHaveAttribute("href", "https://make.powerapps.com/environments/00000000-0000-0000-0000-000000000003/apps/11111111-1111-4111-8111-111111111111/details");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    link.addEventListener("click", (event) => event.preventDefault());
    await user.click(link);
    expect(screen.getByText("0 selected")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review Synthetic app" }));
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "My draft");
    const drawerLink = screen.getAllByRole("link", { name: /Open in Power Apps: Synthetic app/ }).at(-1)!;
    drawerLink.addEventListener("click", (event) => event.preventDefault());
    await user.click(drawerLink);
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("My draft");
    expect(submitReview).not.toHaveBeenCalled(); expect(submitReviews).not.toHaveBeenCalled();
  });

  it("keeps explicitly labeled legacy and managed portal links available in response history", async () => {
    loadReviews.mockResolvedValue(session([
      review({ resourceId: "11111111-1111-4111-8111-111111111111", resourceType: "microsoft.powerapps/modeldrivenapps",
        isCurrent: false, choice: "keep" }),
      review({ itemId: "22222222-2222-4222-8222-222222222222", resourceId: "33333333-3333-4333-8333-333333333333",
        resourceType: "microsoft.powerapps/apps", resourceName: "Managed example", isCurrent: false,
        navigation: { schemaVersion: 1, subType: "microsoftApp" } }),
    ]));
    const user = userEvent.setup(); render(<App />);
    await user.click(await screen.findByRole("tab", { name: "History (2)" }));
    expect(screen.getByRole("link", { name: /Browse apps in this environment/ })).toHaveAttribute("href",
      "https://make.powerapps.com/environments/00000000-0000-0000-0000-000000000003/apps");
    expect(screen.getByRole("link", { name: /Open My Managed Apps: Managed example/ })).toHaveAttribute("href",
      "https://managedapps.cloud.microsoft/");
    await user.click(screen.getByRole("button", { name: "View Synthetic app" }));
    expect(screen.getByText(/Portal links show the resource now, not a historical snapshot/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit response" })).not.toBeInTheDocument();
  });

  it("keeps selections across pages and applies one explicitly confirmed Retire action to the selected reviews", async () => {
    loadReviews.mockResolvedValue(session(rows(30)));
    submitReviews.mockImplementation(async (entries) => ({ saved: bulkSaved(entries), failed: [], notSent: [], warnings: [], cancelled: false }));
    const user = userEvent.setup(); render(<App />);
    await screen.findByRole("button", { name: "Review Resource 0" });
    expect(within(screen.getByRole("table", { name: "Resources to review" })).getAllByRole("row")).toHaveLength(26);
    await user.click(screen.getByRole("checkbox", { name: "Select Resource 0 in Example environment, cycle 1" }));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Resource 29 in Example environment, cycle 1" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Bulk Retire" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("radio", { name: "Retire" })).toBeChecked();
    expect(dialog.getByText(/Retire does not delete apps/)).toBeInTheDocument();
    expect(submitReviews).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Apply Retire to 2 reviews" }));
    expect(await dialog.findByText(/2\/2 confirmed saved/)).toBeInTheDocument();
    expect(submitReviews).toHaveBeenCalledTimes(1);
    expect(submitReviews.mock.calls[0][0].map((entry: { before: AttestationItemView }) => entry.before.resourceName)).toEqual(["Resource 0", "Resource 29"]);
    expect(submitReview).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("tab", { name: "To review (28)" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "History (2)" })).toBeInTheDocument();
  });

  it("selects only the filtered scope, clears hidden selections on a search change, and excludes locked history", async () => {
    const data = rows(5);
    data[0].resourceName = "Alpha one"; data[1].resourceName = "Alpha two";
    data[2].resourceName = "Beta";
    data[3] = { ...data[3], campaignPhase: "closed" };
    data[4] = { ...data[4], isCurrent: false };
    loadReviews.mockResolvedValue(session(data));
    const user = userEvent.setup(); render(<App />);
    await screen.findByRole("button", { name: "Review Alpha one" });
    await user.type(screen.getByRole("textbox", { name: "Find a resource" }), "Alpha");
    await user.click(screen.getByRole("button", { name: "Select all 2 matching current reviews" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await user.clear(screen.getByRole("textbox", { name: "Find a resource" }));
    await user.type(screen.getByRole("textbox", { name: "Find a resource" }), "Beta");
    expect(screen.getByText("0 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bulk Keep" })).toBeDisabled();
    await user.clear(screen.getByRole("textbox", { name: "Find a resource" }));
    await user.click(screen.getByRole("tab", { name: "History (2)" }));
    const table = within(screen.getByRole("table", { name: "Resource review history" }));
    expect(table.getAllByRole("checkbox").every((checkbox) => checkbox.hasAttribute("disabled"))).toBe(true);
  });

  it("keeps existing comments and frozen request IDs and retries only reviews not confirmed saved", async () => {
    const data = rows(2); data[0].comment = "Keep this comment"; data[1].comment = "Keep that comment";
    loadReviews.mockResolvedValue(session(data));
    submitReviews.mockImplementationOnce(async (entries) => ({
      saved: bulkSaved(entries.slice(0, 1)), failed: [{ itemId: data[1].itemId, error: "Synthetic batch failure" }],
      notSent: [], warnings: [], cancelled: false,
    })).mockImplementationOnce(async (entries) => ({ saved: bulkSaved(entries), failed: [], notSent: [], warnings: [], cancelled: false }));
    const user = userEvent.setup(); render(<App />);
    await screen.findByRole("button", { name: "Review Resource 0" });
    await user.click(screen.getByRole("checkbox", { name: "Select current page" }));
    await user.click(screen.getByRole("button", { name: "Bulk Keep" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Existing comments are kept unchanged.")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Apply Keep to 2 reviews" }));
    await dialog.findByText(/1\/2 confirmed saved/);
    await user.click(dialog.getByRole("button", { name: "Retry remaining 1 reviews" }));
    expect(await dialog.findByText(/2\/2 confirmed saved/)).toBeInTheDocument();
    const first = submitReviews.mock.calls[0][0], second = submitReviews.mock.calls[1][0];
    expect(first.map((entry: { submission: { comment: string } }) => entry.submission.comment)).toEqual(["Keep this comment", "Keep that comment"]);
    expect(second).toEqual([first[1]]);
  });

  it("shows a maker message and an advisory past target without disabling the response", async () => {
    loadReviews.mockResolvedValue(session([review({ targetDate: "2000-01-01", instructions: "Please review because this campaign checks ownership." })]));
    const user = userEvent.setup(); render(<App />);
    await screen.findByRole("button", { name: "Review Synthetic app" });
    expect(screen.getByText("Past target — response still welcome")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Select Synthetic app in/ })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Review Synthetic app" }));
    expect(screen.getByText("Maker message")).toBeInTheDocument();
    expect(screen.getByText("Please review because this campaign checks ownership.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Keep/ })).toBeEnabled();
    expect(screen.getByText(/guidance, not a response cutoff/)).toBeInTheDocument();
  });

  it("stops future batches without implying an in-flight batch was rolled back", async () => {
    const data = rows(2); loadReviews.mockResolvedValue(session(data));
    submitReviews.mockImplementation((_entries, options) => new Promise((resolve) => {
      options.signal.addEventListener("abort", () => resolve({
        saved: [], failed: [], notSent: data.map((item) => item.itemId), warnings: [], cancelled: true,
      }), { once: true });
    }));
    const user = userEvent.setup(); render(<App />);
    await screen.findByRole("button", { name: "Review Resource 0" });
    await user.click(screen.getByRole("checkbox", { name: "Select current page" }));
    await user.click(screen.getByRole("button", { name: "Bulk Keep" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Apply Keep to 2 reviews" }));
    expect(screen.getByLabelText("Resource type")).toBeDisabled();
    await user.click(await dialog.findByRole("button", { name: "Stop after current batch" }));
    expect(await dialog.findByText(/Cancelled between batches/)).toBeInTheDocument();
    expect(submitReviews.mock.calls[0][1].signal.aborted).toBe(true);
    expect(dialog.getByRole("button", { name: "Retry remaining 2 reviews" })).toBeEnabled();
  });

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
