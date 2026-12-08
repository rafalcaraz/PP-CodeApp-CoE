import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter } from "react-router-dom";
import type { AttestationCampaignView, AttestationItemView } from "@ppcoe/attestation-contract";
const { campaigns, track, reopen, close } = vi.hoisted(() => ({
  campaigns: vi.fn(), track: vi.fn(), reopen: vi.fn(), close: vi.fn(),
}));
vi.mock("./data", () => ({ attestation: { campaigns, track, reopen, close } }));
vi.mock("../../shared/attestation", async () => await import("../../shared/attestation/links"));
vi.mock("../../shared/resource-table", () => ({
  ResourceTable: ({ label, rows, columns }: {
    label: string; rows: unknown[];
    columns: { id: string; render?: (row: unknown) => React.ReactNode; value: (row: unknown) => unknown }[];
  }) => <table aria-label={label}><tbody>{rows.map((row, index) => <tr key={index}>
    {columns.map((column) => <td key={column.id}>{column.render ? column.render(row) : String(column.value(row) ?? "")}</td>)}
  </tr>)}</tbody></table>,
}));
import { AttestationsView } from "./AttestationsView";
const campaignId = "11111111-1111-1111-1111-111111111111";
const itemId = "22222222-2222-2222-2222-222222222222";
const nextId = "33333333-3333-3333-3333-333333333333";
const campaign: AttestationCampaignView = {
  campaignId, title: "Synthetic campaign", phase: "active", populationMode: "app-snapshot",
  capturedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z", expectedItems: 1,
  scopeJson: '{"kind":"all"}', queryText: "resources | project name",
};
const item: AttestationItemView = {
  itemId, campaignId, campaignTitle: campaign.title, instructions: "", cycle: 1, isCurrent: true,
  resourceId: "synthetic-app", resourceName: "Synthetic app", resourceType: "microsoft.powerapps/canvasapps",
  environmentId: nextId, environmentName: "Example environment", choice: "keep", comment: "",
  submittedAt: "2026-01-01T00:00:00Z", campaignPhase: "active",
};
beforeEach(() => {
  vi.resetAllMocks();
  // JSDOM has no layout; Tabster otherwise treats the dialog as hidden.
  vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1024, 768));
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function(this: HTMLElement) {
    const style = window.getComputedStyle(this);
    if (!this.isConnected || this.hidden || style.position === "fixed" || style.display === "none") return null;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.hidden || window.getComputedStyle(node).display === "none") return null;
    }
    return this.parentElement;
  });
  campaigns.mockResolvedValue([campaign]);
  track.mockResolvedValue([item]);
  reopen.mockResolvedValue({ itemId: nextId, cycle: 2 });
  close.mockResolvedValue({ campaignId, phase: "closed" });
});
afterEach(() => vi.restoreAllMocks());
function show() {
  render(<FluentProvider theme={webLightTheme}><MemoryRouter initialEntries={[`/attestations?campaignId=${campaignId}`]}>
    <AttestationsView />
  </MemoryRouter></FluentProvider>);
}
it("counts only current cycles and reopens only after explicit confirmation", async () => {
  track.mockResolvedValue([{ ...item, cycle: 2 }, { ...item, itemId: nextId, resourceId: "another-app", resourceName: "Another app", choice: null, submittedAt: null },
    { ...item, itemId: campaignId, isCurrent: false, choice: "retire" }]);
  reopen.mockResolvedValue({ itemId: nextId, cycle: 3 });
  const user = userEvent.setup(); show();
  expect(await screen.findByText(/2 current assignments: 1 Keep, 0 Retire, 0 Not mine, 1 without a response/)).toBeInTheDocument();
  expect(screen.getByText(/includes 1 previous cycles/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reopen Synthetic app cycle 2" }));
  expect(reopen).not.toHaveBeenCalled();
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Create new cycle" }));
  await waitFor(() => expect(reopen).toHaveBeenCalledWith(itemId));
  expect(await screen.findByText(/Response cycle 3 created/)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument());
});
it("does not claim closure when the backend rejects it", async () => {
  close.mockRejectedValueOnce(new Error("Synthetic permission failure"));
  const user = userEvent.setup(); show();
  await screen.findByText(/1 current assignments/);
  await user.click(screen.getByRole("button", { name: "Close campaign" }));
  expect(close).not.toHaveBeenCalled();
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close campaign" }));
  expect(await screen.findByText("Synthetic permission failure")).toBeInTheDocument();
  expect(screen.queryByText(/Campaign closed\. Existing responses/)).not.toBeInTheDocument();
});
it("shows an explicit optional-backend error instead of fake empty campaigns", async () => {
  campaigns.mockRejectedValueOnce(new Error("Synthetic solution not installed"));
  show();
  expect(await screen.findByText("Synthetic solution not installed")).toBeInTheDocument();
  expect(screen.queryByRole("table", { name: "Campaigns" })).not.toBeInTheDocument();
});
