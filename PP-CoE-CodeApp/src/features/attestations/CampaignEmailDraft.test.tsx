import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import type { AttestationCampaignView, AttestationItemView } from "@ppcoe/attestation-contract";
const mocks = vi.hoisted(() => ({ load: vi.fn(), formatted: vi.fn() }));
vi.mock("./data", () => ({ loadMakerDraftAssignments: mocks.load, friendlyResourceType: () => "Canvas app" }));
vi.mock("../../shared/email-content", async (original) => ({
  ...await original<typeof import("../../shared/email-content")>(), copyFormattedEmail: mocks.formatted,
}));
import { CampaignEmailDraft } from "./CampaignEmailDraft";

const campaign: AttestationCampaignView = {
  campaignId: "11111111-1111-4111-8111-111111111111", title: "Synthetic campaign", instructions: "Review these apps.",
  phase: "active", populationMode: "app-snapshot", expectedItems: 30, capturedAt: null, createdAt: "2026-01-01",
  scopeJson: "", queryText: "PRIVATE QUERY", description: "PRIVATE DESCRIPTION", targetDate: "2027-01-31",
};
const recipients = [
  { objectId: "22222222-2222-4222-8222-222222222222", displayName: "Maker One", email: "one@example.invalid" },
  { objectId: "33333333-3333-4333-8333-333333333333", displayName: "Maker Two", email: "two@example.invalid" },
];
function rows(ownerId = recipients[0].objectId): AttestationItemView[] {
  return Array.from({ length: 30 }, (_, i) => ({
    itemId: `item-${i}`, campaignId: campaign.campaignId, campaignTitle: campaign.title, instructions: "",
    resourceId: "44444444-4444-4444-8444-444444444444", resourceType: "microsoft.powerapps/canvasapps",
    resourceName: `App ${i}`, environmentId: "55555555-5555-4555-8555-555555555555", environmentName: "Example environment",
    cycle: 1, isCurrent: true, ownerId, choice: null, comment: "", submittedAt: null, campaignPhase: "active",
  }));
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.load.mockResolvedValue(rows()); mocks.formatted.mockResolvedValue(undefined);
});
function show() {
  render(<FluentProvider theme={webLightTheme}>
    <CampaignEmailDraft campaign={campaign} recipients={recipients} appUrl="" />
  </FluentProvider>);
}
it("loads only on request, pages the preview and copies every resource for just the selected maker", async () => {
  const user = userEvent.setup(); show();
  expect(mocks.load).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Prepare draft" }));
  await screen.findByText(/30 current assignments/);
  expect(mocks.load).toHaveBeenCalledWith(campaign.campaignId, recipients[0].objectId, expect.any(AbortSignal));
  expect(screen.getByText("App 24")).toBeInTheDocument();
  expect(screen.queryByText("App 25")).not.toBeInTheDocument();
  expect(screen.getByText(/Review link not configured/)).toBeInTheDocument();
  const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await user.click(screen.getByRole("button", { name: "Copy plain text" }));
  const plain = clipboard.mock.calls[0][0];
  expect(plain).toContain("App 29");
  expect(plain).not.toContain("Maker Two"); expect(plain).not.toContain("PRIVATE");
  await user.click(screen.getByRole("button", { name: "Next draft resources" }));
  expect(screen.getByText("App 29")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Copy formatted email" }));
  expect(mocks.formatted).toHaveBeenCalledWith(expect.stringContaining("App 29"), plain);
  expect(screen.getByRole("status")).toHaveTextContent("No email was sent");
  await user.selectOptions(screen.getByLabelText("Draft recipient"), recipients[1].objectId);
  expect(screen.queryByRole("button", { name: "Copy plain text" })).not.toBeInTheDocument();
  mocks.load.mockResolvedValue(rows(recipients[1].objectId));
  await user.click(screen.getByRole("button", { name: "Prepare draft" }));
  await screen.findByText("To: Maker Two (two@example.invalid)");
  expect(mocks.load).toHaveBeenLastCalledWith(campaign.campaignId, recipients[1].objectId, expect.any(AbortSignal));
});
it("surfaces read and clipboard failures without claiming a prepared or copied draft", async () => {
  mocks.load.mockRejectedValueOnce(new Error("Incomplete assignment read"));
  const user = userEvent.setup(); show();
  await user.click(screen.getByRole("button", { name: "Prepare draft" }));
  await screen.findByText("Incomplete assignment read");
  expect(screen.queryByRole("button", { name: "Copy plain text" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Prepare draft" }));
  await screen.findByText(/30 current assignments/);
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("Clipboard permission denied"));
  await user.click(screen.getByRole("button", { name: "Copy plain text" }));
  await screen.findByText("Clipboard permission denied");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  mocks.formatted.mockRejectedValueOnce(new Error("Formatted copying unavailable. Use Copy plain text."));
  await user.click(screen.getByRole("button", { name: "Copy formatted email" }));
  await screen.findByText("Formatted copying unavailable. Use Copy plain text.");
});
it("aborts pending reads on unmount rather than publishing a stale draft", async () => {
  let signal: AbortSignal | undefined;
  mocks.load.mockImplementation((_campaign, _owner, input: AbortSignal) => {
    signal = input;
    return new Promise(() => {});
  });
  const user = userEvent.setup();
  const { unmount } = render(<FluentProvider theme={webLightTheme}>
    <CampaignEmailDraft campaign={campaign} recipients={recipients} appUrl="" />
  </FluentProvider>);
  await user.click(screen.getByRole("button", { name: "Prepare draft" }));
  await waitFor(() => expect(signal).toBeDefined());
  unmount();
  expect(signal?.aborted).toBe(true);
});
