import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CampaignOutreach } from "./CampaignOutreach";

const mocks = vi.hoisted(() => ({
  load: vi.fn(), save: vi.fn(), mark: vi.fn(), clear: vi.fn(), formatted: vi.fn(), text: vi.fn(),
}));
vi.mock("./data", () => ({
  loadOutreach: mocks.load, saveOutreachTemplate: mocks.save, markOutreach: mocks.mark, clearOutreach: mocks.clear,
}));
vi.mock("../../shared/clipboard", () => ({ copyEmailContent: mocks.formatted, copyText: mocks.text }));
vi.mock("./OutreachEditor", () => ({
  OutreachEditor: ({ value }: { value: unknown }) => <div aria-label="Synthetic editor">{JSON.stringify(value)}</div>,
}));

const campaignId = "11111111-1111-4111-8111-111111111111";
const firstId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";
const otherId = "44444444-4444-4444-8444-444444444444";
const campaign = {
  campaignId, title: "Synthetic outreach campaign", instructions: "Review your resources.", targetDate: null,
  description: "PRIVATE DESCRIPTION", queryText: "PRIVATE QUERY", scopeJson: "PRIVATE SCOPE",
  phase: "active" as const, populationMode: "app-snapshot" as const, capturedAt: null, createdAt: "2026-01-01T00:00:00Z", expectedItems: 2,
};
const template = {
  schemaVersion: 1, subject: "Please review your resources",
  document: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Shared campaign message" }] }] },
  appUrl: `https://play.managedapps.cloud.microsoft/apps/${otherId}`, revision: otherId,
};
const item = {
  itemId: firstId, campaignId, campaignTitle: campaign.title, instructions: "", cycle: 1, isCurrent: true,
  resourceId: firstId, resourceName: "First maker resource", resourceType: "microsoft.powerapps/canvasapps",
  environmentId: otherId, environmentName: "Example environment", ownerId: firstId, choice: null, comment: "",
  submittedAt: null, campaignPhase: "active",
};
const state = {
  campaignId, phase: "active", etag: 'W/"1"', template, records: {},
  items: [item, { ...item, itemId: secondId, ownerId: secondId, resourceName: "Second maker resource", resourceId: secondId }],
  contacts: [
    { objectId: firstId, displayName: "Maker One", email: "one@example.invalid", status: "ready", reason: "", currentCount: 1, pendingCount: 1, fingerprint: "a".repeat(64) },
    { objectId: secondId, displayName: "Maker Two", email: "two@example.invalid", status: "ready", reason: "", currentCount: 1, pendingCount: 1, fingerprint: "b".repeat(64) },
    { objectId: otherId, displayName: "Unresolved maker", email: "", status: "no-email", reason: "No reported email", currentCount: 1, pendingCount: 1, fingerprint: "c".repeat(64) },
  ],
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.load.mockResolvedValue(state);
  mocks.mark.mockResolvedValue({ ...state, etag: 'W/"2"' });
  mocks.clear.mockResolvedValue({ ...state, etag: 'W/"2"' });
  mocks.save.mockImplementation(async (_id, value) => ({ ...state, template: value, etag: 'W/"2"' }));
});

it("copies a generic BCC body and exact ready addresses without marking anything sent", async () => {
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={vi.fn()} />);
  await user.click(await screen.findByRole("checkbox", { name: "Select Maker One" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Maker Two" }));
  expect(screen.getByRole("checkbox", { name: "Select Unresolved maker" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Prepare email preview" }));
  await user.click(screen.getByRole("button", { name: "Copy BCC addresses" }));
  expect(mocks.text).toHaveBeenLastCalledWith("one@example.invalid; two@example.invalid");
  await user.click(screen.getByRole("button", { name: "Copy formatted email" }));
  const [html, plain] = mocks.formatted.mock.calls[0];
  expect(html + plain).not.toMatch(/First maker resource|Second maker resource|PRIVATE|one@example|two@example/);
  expect(mocks.mark).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Mark prepared recipients as sent manually" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("one@example.invalid")).toBeInTheDocument();
  expect(within(dialog).getByText("two@example.invalid")).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Confirm manual-send record" }));
  expect(mocks.mark).toHaveBeenCalledWith(expect.objectContaining({
    recipients: [
      { objectId: firstId, email: "one@example.invalid", fingerprint: "a".repeat(64) },
      { objectId: secondId, email: "two@example.invalid", fingerprint: "b".repeat(64) },
    ],
  }), 'W/"1"');
  expect(await screen.findByText(/Manual outreach state saved and verified/)).toBeInTheDocument();
});

it("exposes only the individual address beside an isolated individual draft", async () => {
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={vi.fn()} />);
  await screen.findByRole("checkbox", { name: "Select Maker One" });
  await user.click(screen.getByRole("tab", { name: "Individual maker" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Individual recipient" }), firstId);
  await user.click(screen.getByRole("button", { name: "Prepare email preview" }));
  expect(screen.queryByRole("button", { name: "Copy BCC addresses" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Copy plain text" }));
  const plain = mocks.text.mock.calls[0][0];
  expect(plain).toContain("First maker resource");
  expect(plain).not.toMatch(/Second maker resource|PRIVATE/);
});

it("blocks preparation while dirty and retries an uncertain template save with the same revision", async () => {
  mocks.save.mockRejectedValueOnce(new Error("Synthetic readback unavailable"));
  const navigation = vi.fn(), user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={navigation} />);
  const subject = await screen.findByRole("textbox", { name: "Email subject" });
  await user.clear(subject); await user.type(subject, "Updated campaign context");
  expect(navigation).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole("button", { name: "Prepare email preview" })).toBeDisabled();
  await user.click(await screen.findByRole("button", { name: "Save shared template" }));
  expect(await screen.findByText("Synthetic readback unavailable")).toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: "Save shared template" }));
  expect(await screen.findByText(/Shared template saved and verified/)).toBeInTheDocument();
  expect(mocks.save.mock.calls[1]).toEqual(mocks.save.mock.calls[0]);
  expect(navigation).toHaveBeenLastCalledWith(false);
});

it("retains the exact manual-send operation for an explicit retry and surfaces clipboard rejection", async () => {
  mocks.mark.mockRejectedValueOnce(new Error("Synthetic conditional conflict"));
  mocks.formatted.mockRejectedValueOnce(new Error("Synthetic clipboard denied"));
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={vi.fn()} />);
  await user.click(await screen.findByRole("checkbox", { name: "Select Maker One" }));
  await user.click(screen.getByRole("button", { name: "Prepare email preview" }));
  await user.click(screen.getByRole("button", { name: "Copy formatted email" }));
  expect(await screen.findByText("Synthetic clipboard denied")).toBeInTheDocument();
  expect(mocks.mark).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Mark prepared recipients as sent manually" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm manual-send record" }));
  expect(await screen.findByText("Synthetic conditional conflict")).toBeInTheDocument();
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm manual-send record" }));
  expect(await screen.findByText(/Manual outreach state saved and verified/)).toBeInTheDocument();
  expect(mocks.mark.mock.calls[1]).toEqual(mocks.mark.mock.calls[0]);
});

it("shows an actionable missing-schema error and permits a fresh load", async () => {
  mocks.load.mockRejectedValueOnce(new Error("Install the matching outreach schema."));
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={vi.fn()} />);
  expect(await screen.findByText("Install the matching outreach schema.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry outreach loading" }));
  expect(await screen.findByRole("table", { name: "Campaign outreach recipients" })).toBeInTheDocument();
});

it("clears hidden selections when the outreach filter changes", async () => {
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={vi.fn()} />);
  await user.click(await screen.findByRole("checkbox", { name: "Select Maker One" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Email outreach filter" }), "attention");
  expect(screen.getByText(/0 selected across pages/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Prepare email preview" })).toBeDisabled();
});

it("resets the message only after confirmation and preserves the configured review destination", async () => {
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={campaign} onNavigationBlockedChange={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name: "Reset to default" }));
  expect(mocks.save).not.toHaveBeenCalled();
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset editor" }));
  await user.click(await screen.findByRole("button", { name: "Save shared template" }));
  expect(await screen.findByText(/Shared template saved and verified/)).toBeInTheDocument();
  expect(mocks.save).toHaveBeenCalledWith(campaignId, expect.objectContaining({ appUrl: template.appUrl }), 'W/"1"');
});

it("keeps closed campaign outreach read-only", async () => {
  mocks.load.mockResolvedValue({ ...state, phase: "closed" });
  render(<CampaignOutreach campaign={{ ...campaign, phase: "closed" }} onNavigationBlockedChange={vi.fn()} />);
  expect(await screen.findByText("Campaign is closed. Outreach is read-only.")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Email subject" })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: "Select Maker One" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save shared template" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Prepare email preview" })).toBeDisabled();
});

it("starts a formal email with the campaign Maker Message and an administrator-supplied app link", async () => {
  mocks.load.mockResolvedValue({ ...state, template: null });
  const user = userEvent.setup();
  render(<CampaignOutreach campaign={{ ...campaign, targetDate: "2027-01-31" }} onNavigationBlockedChange={vi.fn()} />);
  expect(await screen.findByText("Hello,")).toBeInTheDocument();
  expect(screen.getByLabelText("Synthetic editor")).toHaveTextContent(campaign.instructions);
  expect(screen.getByText(/^Target date:/)).toHaveTextContent("not a response cutoff");
  await user.type(screen.getByRole("textbox", { name: "Attestation app link" }), template.appUrl);
  await user.click(screen.getByRole("button", { name: "Save shared template" }));
  expect(await screen.findByText(/Shared template saved and verified/)).toBeInTheDocument();
  expect(mocks.save).toHaveBeenCalledWith(campaignId, expect.objectContaining({ appUrl: template.appUrl }), 'W/"1"');
  await user.click(screen.getByRole("checkbox", { name: "Select Maker One" }));
  await user.click(screen.getByRole("button", { name: "Prepare email preview" }));
  await user.click(screen.getByRole("button", { name: "Copy plain text" }));
  expect(mocks.text).toHaveBeenLastCalledWith(expect.stringMatching(/Hello,[\s\S]*Review your resources\.[\s\S]*target date:[\s\S]*https:\/\/play\.managedapps\.cloud\.microsoft\/apps\//i));
});
