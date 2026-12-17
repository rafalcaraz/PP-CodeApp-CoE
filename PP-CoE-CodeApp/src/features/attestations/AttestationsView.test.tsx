import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { AttestationCampaignView, AttestationItemView } from "@ppcoe/attestation-contract";
const mocks = vi.hoisted(() => ({
  campaigns: vi.fn(), identity: vi.fn(), groups: vi.fn(), itemPage: vi.fn(), track: vi.fn(), checkSchema: vi.fn(),
  reopen: vi.fn(), close: vi.fn(), deleteImpact: vi.fn(), deleteCampaign: vi.fn(), deletionStatus: vi.fn(),
  recordObservation: vi.fn(), checkRetirementInventory: vi.fn(), loadCampaignRetirements: vi.fn(),
  lookupUser: vi.fn(), requestMakerNotification: vi.fn(),
}));
vi.mock("../../data/userEnrichment", () => ({ lookupUser: mocks.lookupUser }));
vi.mock("./data", () => ({ attestation: mocks, checkRetirementInventory: mocks.checkRetirementInventory, loadCampaignRetirements: mocks.loadCampaignRetirements,
  friendlyResourceType: () => "Friendly resource label" }));
vi.mock("../../shared/attestation", async () => await import("../../shared/attestation/links"));
vi.mock("../../components/UserChip", () => ({ UserChip: ({ id }: { id: string }) => <span>{id}</span> }));
vi.mock("../../hooks/useUserDisplay", () => ({ useUserDisplay: () => ({ status: "resolved", user: { displayName: "Example maker" } }) }));
vi.mock("../../shared/resource-table", () => ({
  ResourceTable: ({ label, rows, columns }: {
    label: string; rows: unknown[];
    columns: { id: string; render?: (row: unknown) => React.ReactNode; value: (row: unknown) => unknown }[];
  }) => <table aria-label={label}><tbody>{rows.map((row, index) => <tr key={index}>
    {columns.map((column) => <td key={column.id}>{column.render ? column.render(row) : String(column.value(row) ?? "")}</td>)}
  </tr>)}</tbody></table>,
}));
import { AttestationRoute } from "./AttestationsView";
const campaignId = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const nextId = "33333333-3333-4333-8333-333333333333";
const campaign: AttestationCampaignView = {
  campaignId, title: "Synthetic campaign", instructions: "Review these captured resources.", phase: "active", populationMode: "app-snapshot",
  capturedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z", expectedItems: 2,
  scopeJson: '{"kind":"all"}', queryText: "resources | project name",
};
const item: AttestationItemView = {
  itemId, campaignId, campaignTitle: campaign.title, instructions: "", cycle: 1, isCurrent: true,
  resourceId: "synthetic-app", resourceName: "Synthetic app", resourceType: "microsoft.powerapps/canvasapps",
  environmentId: nextId, environmentName: "Example environment", choice: "keep", comment: "", ownerId: nextId,
  submittedAt: "2026-01-01T00:00:00Z", campaignPhase: "active", responseKey: nextId, responseRevision: nextId,
};
const group = { campaignId, ownerId: nextId, environmentId: nextId, environmentName: "Example environment",
  resourceType: item.resourceType, choice: "keep", assigned: 1, lastResponse: item.submittedAt };
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1024, 768));
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function(this: HTMLElement) {
    const style = window.getComputedStyle(this);
    if (!this.isConnected || this.hidden || style.position === "fixed" || style.display === "none") return null;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.hidden || window.getComputedStyle(node).display === "none") return null;
    }
    return this.parentElement;
  });
  mocks.campaigns.mockResolvedValue([campaign]);
  mocks.checkSchema.mockResolvedValue(undefined);
  mocks.identity.mockResolvedValue({ canAdminister: true });
  mocks.groups.mockResolvedValue([group, { ...group, choice: null, lastResponse: null }]);
  mocks.itemPage.mockImplementation(async (_id, history) => ({ rows: [{ ...item, isCurrent: !history }] }));
  mocks.reopen.mockResolvedValue({ itemId: nextId, cycle: 2 });
  mocks.close.mockResolvedValue({ campaignId, phase: "closed" });
  mocks.deleteImpact.mockResolvedValue({ assignments: 543, current: 500, responses: 43, fingerprint: "fresh complete impact" });
  mocks.deleteCampaign.mockResolvedValue(undefined);
  mocks.deletionStatus.mockResolvedValue({ complete: false, campaignPresent: false, remainingCycles: 20 });
  mocks.lookupUser.mockResolvedValue({ ok: true, data: { id: nextId, displayName: "Example maker", mail: "maker@example.invalid", enabled: true } });
});
afterEach(() => vi.restoreAllMocks());
function show(path = `/attestations?campaignId=${campaignId}`) {
  render(<FluentProvider theme={webLightTheme}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/attestations" element={<AttestationRoute />} />
    <Route path="/attestations/:campaignId" element={<AttestationRoute />} />
  </Routes></MemoryRouter></FluentProvider>);
}
it("preserves old deep links but opens a dedicated workspace without loading history for progress", async () => {
  show();
  expect(await screen.findByText("1/2 answered")).toBeInTheDocument();
  expect(screen.getByText(campaign.instructions!)).toBeInTheDocument();
  expect(screen.getByText(/1 Keep · 0 Retire · 0 Not mine · 1 Pending/)).toBeInTheDocument();
  expect(screen.queryByRole("table", { name: "Campaigns" })).not.toBeInTheDocument();
  expect(mocks.track).not.toHaveBeenCalled(); expect(mocks.itemPage).not.toHaveBeenCalled();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0.5");
  expect(screen.getByText(/Set up the maker app link to enable Copy maker link/)).toBeInTheDocument();
  expect(screen.getByText(/No current Retire intentions to check/)).toBeInTheDocument();
  expect(screen.getByText(/Resolve maker contacts to enable copying eligible recipients/)).toBeInTheDocument();
});
it("resolves only captured makers and confirms a no-email notification placeholder with a frozen retry", async () => {
  const user = userEvent.setup();
  mocks.requestMakerNotification.mockRejectedValueOnce(new Error("Synthetic timeout")).mockImplementation(async (input) => ({
    status: "requested", requestId: input.requestId, requestedAt: "2026-12-08T12:00:00Z", snapshot: null,
  }));
  show(); await screen.findByText("1/2 answered");
  expect(mocks.lookupUser).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Notify makers (placeholder)" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Resolve maker contacts" }));
  await screen.findByRole("table", { name: "Campaign maker contacts" });
  expect(mocks.lookupUser).toHaveBeenCalledExactlyOnceWith(nextId);
  const clipboard = vi.spyOn(navigator.clipboard, "writeText");
  await user.click(screen.getByRole("button", { name: "Copy email addresses" }));
  expect(clipboard).toHaveBeenCalledWith("maker@example.invalid");
  await user.click(screen.getByRole("button", { name: "Notify makers (placeholder)" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/this app sends no email/i)).toBeInTheDocument();
  expect(mocks.requestMakerNotification).not.toHaveBeenCalled();
  await user.click(dialog.getByRole("button", { name: /Record notification request/ }));
  await dialog.findByText("Synthetic timeout");
  await user.click(dialog.getByRole("button", { name: "Retry same notification request" }));
  await screen.findByText(/Notification request recorded \(placeholder\)/);
  expect(mocks.requestMakerNotification.mock.calls[0][0]).toEqual(mocks.requestMakerNotification.mock.calls[1][0]);
  expect(mocks.requestMakerNotification.mock.calls[0][0]).toMatchObject({ campaignId,
    recipients: [{ objectId: nextId, displayName: "Example maker", email: "maker@example.invalid" }],
  });
  expect(mocks.close).not.toHaveBeenCalled();
});
it("keeps history read-only, current resources paged, and reopen behind confirmation", async () => {
  const user = userEvent.setup(); show(`/attestations/${campaignId}`);
  await screen.findByText("1/2 answered");
  await user.click(screen.getByRole("tab", { name: "Resources" }));
  await screen.findByRole("table", { name: "Campaign resources" });
  await user.click(screen.getByRole("tab", { name: "Resources" }));
  expect(screen.getByRole("table", { name: "Campaign resources" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reopen Synthetic app cycle 1" }));
  expect(mocks.reopen).not.toHaveBeenCalled();
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Create new cycle" }));
  await waitFor(() => expect(mocks.reopen).toHaveBeenCalledWith(itemId));
  await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument());
  await user.click(await screen.findByRole("tab", { name: "History" }));
  await screen.findByRole("table", { name: "Campaign history" });
  expect(mocks.itemPage).toHaveBeenLastCalledWith(campaignId, true, undefined, {});
  expect(screen.queryByRole("button", { name: /Reopen Synthetic/ })).not.toBeInTheDocument();
});
it("requires fresh all-cycle impact and exact name even for an active campaign", async () => {
  const user = userEvent.setup(); show(); await screen.findByText("1/2 answered");
  await user.click(screen.getByRole("button", { name: "More" }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete campaign" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText(/543 assignment cycles \(500 current\), including 43 responses/)).toBeInTheDocument();
  expect(dialog.getByText(/makers may still be responding/)).toBeInTheDocument();
  const submit = dialog.getByRole("button", { name: "Delete campaign and history" });
  expect(submit).toBeDisabled();
  await user.type(dialog.getByLabelText("Type the exact campaign name"), campaign.title);
  expect(submit).toBeEnabled(); expect(mocks.deleteCampaign).not.toHaveBeenCalled();
  await user.click(submit);
  await waitFor(() => expect(mocks.deleteCampaign).toHaveBeenCalledWith(campaignId, campaign.title, "fresh complete impact"));
});
it("does not call ambiguous deletion success and offers a cleanup recheck", async () => {
  mocks.deleteCampaign.mockRejectedValueOnce(new Error("Deletion pending"));
  const user = userEvent.setup(); show(); await screen.findByText("1/2 answered");
  await user.click(screen.getByRole("button", { name: "More" }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete campaign" }));
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByText(/543 assignment cycles/);
  await user.type(dialog.getByLabelText("Type the exact campaign name"), campaign.title);
  await user.click(dialog.getByRole("button", { name: "Delete campaign and history" }));
  expect(await dialog.findByText("Deletion pending")).toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Recheck deletion status" }));
  expect(await dialog.findByText(/20 remaining assignment cycles/)).toBeInTheDocument();
});
it("does not claim closure when rejected", async () => {
  mocks.close.mockRejectedValueOnce(new Error("Synthetic permission failure"));
  const user = userEvent.setup(); show(); await screen.findByText("1/2 answered");
  await user.click(screen.getByRole("button", { name: "Close campaign" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close campaign" }));
  expect(await screen.findByText("Synthetic permission failure")).toBeInTheDocument();
});
it("keeps administrative mutations disabled until the connection caller is an administrator", async () => {
  mocks.identity.mockResolvedValueOnce({ canAdminister: false }); show();
  await screen.findByText("1/2 answered");
  expect(screen.getByRole("button", { name: "Close campaign" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "More" })).toBeDisabled();
});
it("aggregates only the visible campaign page and reuses bounded local cached counts on return", async () => {
  const rows = Array.from({ length: 26 }, (_, index) => ({ ...campaign,
    campaignId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, title: `Campaign ${index}` }));
  mocks.campaigns.mockResolvedValue(rows); mocks.groups.mockResolvedValue([]);
  const user = userEvent.setup(); show("/attestations");
  await screen.findByText("Campaign page 1 of 2");
  await waitFor(() => expect(mocks.groups).toHaveBeenCalledTimes(25));
  expect(mocks.track).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Next campaigns" }));
  await waitFor(() => expect(mocks.groups).toHaveBeenCalledTimes(26));
  expect(mocks.groups).toHaveBeenLastCalledWith(rows[25].campaignId);
  await user.click(screen.getByRole("button", { name: "Previous campaigns" }));
  await screen.findByText("Campaign page 1 of 2");
  expect(mocks.groups).toHaveBeenCalledTimes(26);
});
it("uses campaign-wide denominators while narrowing by maker across five environments", async () => {
  mocks.groups.mockResolvedValue(Array.from({ length: 5 }, (_, i) => ({ ...group,
    environmentId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, environmentName: `Environment ${i}`, assigned: 10 })));
  const user = userEvent.setup(); show(); await screen.findByText("50/50 answered");
  await user.click(screen.getByRole("tab", { name: "Makers" }));
  const table = within(await screen.findByRole("table", { name: "Campaign makers" }));
  expect(table.getAllByRole("row")).toHaveLength(1);
  await user.click(table.getByRole("button", { name: "View resources" }));
  await screen.findByRole("table", { name: "Campaign resources" });
  expect(mocks.itemPage).toHaveBeenLastCalledWith(campaignId, false, undefined, { ownerId: nextId });
  expect(screen.getByText(/Campaign-wide: 50\/50 answered/)).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Example maker" })).toHaveValue(nextId);
});
it("checks only visible current Retire rows and persists observations separately from responses", async () => {
  const retire = { ...item, choice: "retire" as const };
  mocks.itemPage.mockResolvedValue({ rows: [retire, { ...item, itemId: nextId }] });
  const observation = { state: "not-found", source: "power-platform-inventory", reason: "complete-inventory" };
  mocks.checkRetirementInventory.mockResolvedValue(new Map([[itemId, observation]]));
  mocks.recordObservation.mockResolvedValue({ ...retire, retirementObservation: {
    ...observation, responseKey: nextId, responseRevision: nextId, cycle: 1, actorId: nextId, observedAt: "2026-01-02T00:00:00Z",
  } });
  const user = userEvent.setup(); show(); await screen.findByText("1/2 answered");
  await user.click(screen.getByRole("tab", { name: "Resources" }));
  await screen.findByRole("table", { name: "Campaign resources" });
  await user.click(screen.getByRole("button", { name: "Check loaded batch (1 Retire)" }));
  await waitFor(() => expect(mocks.checkRetirementInventory).toHaveBeenCalledWith([retire], expect.any(AbortSignal), expect.any(Function)));
  expect(mocks.recordObservation).toHaveBeenCalledWith(retire, observation);
  expect(await screen.findByText(/1 retirement observations saved/)).toBeInTheDocument();
});
it("offers full-campaign checks separately from the loaded page and shows real retirement follow-through totals", async () => {
  const retire = { ...item, choice: "retire" as const };
  mocks.groups.mockResolvedValue([
    { ...group, choice: "retire", assigned: 2, retirementState: "still-present" },
    { ...group, choice: "retire", assigned: 3, retirementState: "not-found" },
    { ...group, choice: "retire", assigned: 4, retirementState: "unable" },
    { ...group, choice: "retire", assigned: 5, retirementState: null },
  ]);
  mocks.loadCampaignRetirements.mockResolvedValue([retire]);
  const observation = { state: "still-present", source: "power-platform-inventory", reason: "complete-inventory" };
  mocks.checkRetirementInventory.mockResolvedValue(new Map([[itemId, observation]]));
  mocks.recordObservation.mockResolvedValue(retire);
  const user = userEvent.setup(); show();
  expect(await screen.findByText(/14 current Retire intentions: 2 Still present, 3 Not found/)).toBeInTheDocument();
  expect(screen.getByText(/4 Unable to verify, 5 Not checked/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Check all current Retire assignments" }));
  await waitFor(() => expect(mocks.loadCampaignRetirements).toHaveBeenCalledWith(campaignId, expect.any(AbortSignal), expect.any(Function)));
  expect(await screen.findByText(/saved for all current Retire assignments in this campaign/)).toBeInTheDocument();
  expect(mocks.itemPage).not.toHaveBeenCalled();
});
it("never displays unavailable aggregate totals as zero or a preparing/query request as complete", async () => {
  mocks.campaigns.mockResolvedValue([{ ...campaign, populationMode: "query-request", phase: "preparing", expectedItems: null }]);
  mocks.groups.mockResolvedValue([]); show();
  expect(await screen.findByText("Population not confirmed complete")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
});
it("keeps a partial full-campaign failure visible after refreshing saved outcomes on Overview", async () => {
  mocks.groups.mockResolvedValue([{ ...group, choice: "retire", assigned: 2, retirementState: null }]);
  const retire = { ...item, choice: "retire" as const }, other = { ...retire, itemId: nextId };
  mocks.loadCampaignRetirements.mockResolvedValue([retire, other]);
  const observation = { state: "still-present", source: "power-platform-inventory", reason: "complete-inventory" };
  mocks.checkRetirementInventory.mockResolvedValue(new Map([[itemId, observation], [nextId, observation]]));
  mocks.recordObservation.mockResolvedValueOnce(retire).mockRejectedValueOnce(new Error("Response changed while checking"));
  const user = userEvent.setup(); show(); await screen.findByText("2/2 answered");
  await user.click(screen.getByRole("button", { name: "Check all current Retire assignments" }));
  expect(await screen.findByText(/Response changed while checking\.? 1 observations saved before stopping/)).toBeInTheDocument();
  await waitFor(() => expect(mocks.campaigns).toHaveBeenCalledTimes(2));
  expect(screen.getByText(/Response changed while checking\.? 1 observations saved before stopping/)).toBeInTheDocument();
});
it("shows explicit optional-backend and aggregate failures without fake empty progress", async () => {
  mocks.groups.mockRejectedValueOnce(new Error("Aggregate limit exceeded")); show();
  expect(await screen.findByText(/Aggregate limit exceeded/)).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
});
it("explains an old connected backend and blocks mutations without hiding the campaign or faking retirement status", async () => {
  mocks.groups.mockRejectedValue(new Error(JSON.stringify({ error: {
    code: "0x80060888", message: "Could not find a property named 'msftcsa_retirementstate' on type 'Microsoft.Dynamics.CRM.msftcsa_attestationitem'.",
  } })));
  const user = userEvent.setup(); show();
  expect(await screen.findByText("Campaign backend upgrade required")).toBeInTheDocument();
  expect(screen.getByText(/npm run dev starts the frontend only/)).toBeInTheDocument();
  expect(screen.queryByText(/Refresh to retry/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Close campaign" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "More" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Check all current Retire assignments" })).toBeDisabled();
  await user.click(screen.getByRole("tab", { name: "Resources" }));
  await screen.findByRole("table", { name: "Campaign resources" });
  expect(screen.getByText("Backend upgrade required")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Check loaded batch/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /Reopen Synthetic app/ })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(screen.getByRole("button", { name: "More" })).toBeDisabled();
  expect(mocks.close).not.toHaveBeenCalled(); expect(mocks.deleteCampaign).not.toHaveBeenCalled();
});
it("does not render a redundant outer campaign pager for a single page", async () => {
  show("/attestations");
  await screen.findByRole("table", { name: "Campaigns" });
  expect(screen.queryByRole("button", { name: "Previous campaigns" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Next campaigns" })).not.toBeInTheDocument();
});
