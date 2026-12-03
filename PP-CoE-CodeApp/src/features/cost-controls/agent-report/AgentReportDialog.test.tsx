import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resourceKey } from "../../../shared/credit-reports";
import { AgentReportDialog } from "./AgentReportDialog";
import { botId, sampleInventory, sampleReport, selectedRange } from "./fixtures.test-support";

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("./workbook", () => ({ downloadAgentWorkbook: download }));
afterEach(cleanup);
beforeEach(() => { download.mockReset(); download.mockResolvedValue(undefined); });
function mount(report = sampleReport(), inventory: typeof sampleInventory | null = sampleInventory) {
  const close = vi.fn();
  const element = (next = report) => <FluentProvider theme={webLightTheme}><AgentReportDialog report={next} inventory={inventory ?? undefined}
    initialKey={resourceKey("dev", botId)} initialSchema={inventory ? "family_a" : ""} range={selectedRange} grain="week" onClose={close} /></FluentProvider>;
  const view = render(element());
  return { ...view, close, element };
}
function reviewReport() {
  fireEvent.click(screen.getByRole("button", { name: "Choose environments and dates" }));
  fireEvent.click(screen.getByRole("button", { name: "Review maker report" }));
}
describe("maker report workflow", () => {
  it("adds a historical member, confirms selected environments and downloads the reviewed cohort", async () => {
    mount();
    expect(screen.getByRole("region", { name: "Selected report members" })).toHaveTextContent("Report members (3)");
    fireEvent.click(screen.getByText("Add historical or unmatched reported entries", { selector: "summary" }));
    fireEvent.change(screen.getByLabelText("Find a reported entry to add"), { target: { value: "historical" } });
    fireEvent.click(screen.getByRole("button", { name: "Add historical · dev · historical" }));
    expect(screen.getByRole("region", { name: "Selected report members" })).toHaveTextContent("Operator-added entry");
    fireEvent.click(screen.getByRole("button", { name: "Choose environments and dates" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "prod · prod" }));
    fireEvent.click(screen.getByRole("button", { name: "Review maker report" }));
    expect(screen.getByRole("region", { name: "Members included in download" })).toHaveTextContent("3 members across 2 environments");
    expect(screen.getByText("19", { selector: "dd" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Download Excel" }));
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    const data = download.mock.calls[0][0];
    expect(data.totals.total).toBe(19);
    expect(data.members.some((member: { environmentId: string }) => member.environmentId === "prod")).toBe(false);
    expect(data.members.find((member: { resourceId: string }) => member.resourceId === "historical").basis).toBe("manual");
    expect(await screen.findByRole("status")).toHaveTextContent("Excel download started");
  });
  it("shows invalid/empty selection errors and preserves review when download fails", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Choose environments and dates" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    fireEvent.click(screen.getByRole("button", { name: "Review maker report" }));
    expect(screen.getByText("Choose at least one environment.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.change(screen.getByLabelText("Report through UTC"), { target: { value: "2026-10-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Review maker report" }));
    expect(screen.getByText(/start date must be on or before/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Report through UTC"), { target: { value: selectedRange.endDate } });
    fireEvent.click(screen.getByRole("button", { name: "Review maker report" }));
    download.mockRejectedValueOnce(new Error("Synthetic workbook failure"));
    fireEvent.click(screen.getByRole("button", { name: "Download Excel" }));
    expect(await screen.findByText("Synthetic workbook failure")).toBeVisible();
    expect(screen.getByText("38", { selector: "dd" })).toBeVisible();
    expect(screen.queryByText(/Excel download started/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download Excel" }));
    await screen.findByText(/Excel download started/);
    expect(download).toHaveBeenCalledTimes(2);
  });
  it("prevents downloading a stale selection when the reports change", () => {
    const report = sampleReport(), view = mount(report);
    reviewReport();
    view.rerender(view.element({ ...report, loadedAt: "2026-12-02T12:00:00Z" }));
    expect(screen.getByText("Report inputs changed")).toBeVisible();
    expect(screen.getByRole("button", { name: "Download Excel" })).toBeDisabled();
    expect(download).not.toHaveBeenCalled();
  });
  it("searches current schema or IDs and permits report-only selection without a family", () => {
    mount(sampleReport(), null);
    fireEvent.change(screen.getByLabelText("Find agent by name, schema or ID"), { target: { value: botId } });
    expect(within(screen.getByLabelText("Agent search results")).getAllByRole("button")).toHaveLength(2);
    fireEvent.click(within(screen.getByLabelText("Agent search results")).getAllByRole("button")[1]);
    expect(screen.getByRole("region", { name: "Selected report members" })).toHaveTextContent("Report members (1)");
    expect(screen.getByText("Selected reported entry")).toBeVisible();
    reviewReport();
    expect(screen.getByRole("button", { name: "Download Excel" })).toBeEnabled();
  });
});
