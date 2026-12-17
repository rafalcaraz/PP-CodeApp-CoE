import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCreditReports, readCreditReport, retainCreditReport } from "../../shared/credit-reports";
import { ConsumptionDashboard } from "./ConsumptionDashboard";
import type { ConsumptionInventory } from "../../shared/credit-reports";

const { match, matchApps } = vi.hoisted(() => ({ match: vi.fn(), matchApps: vi.fn() }));
vi.mock("../../data/dashboardCreditInventory", () => ({ loadConsumptionInventory: match, loadManagedAppConsumptionInventory: matchApps }));
vi.mock("recharts", async (original) => ({
  ...await original<typeof import("recharts")>(),
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
const { Blob: NodeBlob } = await vi.importActual<{ Blob: typeof Blob }>("node:buffer");
const header = "ConsumptionDate,TenantID,EnvironmentID,EnvironmentName,ResourceID,ResourceName,Product,Feature,BilledCredits,NonBilledCredits";
const csv = `${header}\n2026-10-25,tenant-a,dev,Development,bot,Sample agent,Copilot Studio,Answers,10,40\n2026-11-01,tenant-a,prod,Production,bot,Sample agent,Copilot Studio,Tools,30,10`;
const billing = "BilledDate,TenantID,EnvironmentID,EnvironmentName,EntitlementID,BillingPolicyId,AllocatedCapacityPackCredits,CapacityPackCreditsConsumed,PayGoConsumedQuantity\n2026-11-01,tenant-a,prod,Production,credits,policy,500,7,3";
const inventory: ConsumptionInventory = {
  loadedAt: "2026-11-24T00:00:00Z",
  agents: [{ environmentId: "dev", resourceId: "bot", schemaName: "prefix_sample", name: "Sample agent" }, { environmentId: "prod", resourceId: "bot", schemaName: "prefix_sample", name: "Sample agent" }, { environmentId: "staging", resourceId: "bot", schemaName: "prefix_sample", name: "Sample agent" }],
  environments: [{ id: "dev", name: "Development", groupId: "g1", groupName: "Test group", type: "Sandbox" }, { id: "staging", name: "Staging", groupId: "", groupName: "", type: "Sandbox" }],
};
async function load(text = csv) { retainCreditReport(await readCreditReport(new Blob([text]), "daily.csv", { source: "upload" })); }
function workspace() { return within(screen.getByRole("region", { name: /^(Resource|Funding) reporting workspace$/ })); }
function mount(options = true) {
  const result = render(<FluentProvider theme={webLightTheme}><ConsumptionDashboard onAcquire={vi.fn()} /></FluentProvider>);
  if (options) fireEvent.click(screen.getByRole("button", { name: "Period and view options" }));
  return result;
}
function openWorkload(name: string) {
  fireEvent.click(within(screen.getByRole("table", { name: "Reported workload credits" })).getByRole("button", { name }));
  fireEvent.click(screen.getByRole("button", { name: "Open workload analysis" }));
}
beforeEach(() => { vi.stubGlobal("Blob", NodeBlob); vi.stubGlobal("scrollTo", vi.fn()); clearCreditReports(); match.mockReset(); matchApps.mockReset(); match.mockResolvedValue(inventory); });
afterEach(() => { cleanup(); clearCreditReports(); vi.unstubAllGlobals(); });

describe("Consumption & Value", () => {
  async function compareWorkload() {
    fireEvent.click(screen.getByRole("button", { name: "Enrich with inventory" }));
    fireEvent.click(screen.getByLabelText("I confirm this report scope belongs to the connected inventory tenant"));
    fireEvent.click(screen.getByRole("button", { name: "Match current inventory" }));
    await screen.findByText(/3 agent records read/);
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    const row = within(screen.getByRole("table", { name: "Reported workload credits" })).getByRole("row", { name: /Sample agent Development/ });
    fireEvent.click(within(row).getByRole("button", { name: "Sample agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Open workload analysis" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare deployments" }));
  }
  it("offers one report-details action with source availability instead of stacked explanations", async () => {
    await load(); mount();
    expect(screen.queryByRole("table", { name: "Consumption report areas" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Report details" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Report details" }));
    const table = screen.getByRole("table", { name: "Consumption report areas" });
    expect(within(table).getByRole("row", { name: /Feature Feature/ })).toHaveTextContent("2 / 2");
    expect(within(table).getByRole("row", { name: /Model LLMModel/ })).toHaveTextContent("Column not supplied");
  });
  it("updates every deployment projection for selected environments, retains labels and returns from drill-down", async () => {
    await load(); mount();
    await compareWorkload();
    expect(screen.getByRole("group", { name: "Environments in this comparison" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Temporary stage for Development"), { target: { value: "Dev" } });
    fireEvent.change(screen.getByLabelText("Temporary stage for Staging"), { target: { value: "Dev" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Production" }));
    expect(screen.getByLabelText("Selected deployment credits")).toHaveTextContent("Total reported credits: 50");
    fireEvent.click(within(screen.getByRole("region", { name: "Deployment drivers" })).getByRole("tab", { name: "Table" }));
    expect(screen.getByRole("table", { name: "Selected deployment drivers" })).not.toHaveTextContent("Tools");
    expect(screen.getByRole("table", { name: "Monthly reported activity by environment" })).not.toHaveTextContent("Production");
    expect(within(screen.getByRole("table", { name: "Monthly reported activity by environment" })).getByRole("row", { name: /Staging/ })).toHaveTextContent("Not reported");
    fireEvent.click(screen.getByRole("button", { name: "Inspect Development" }));
    expect(screen.getByText("Focused environment: Development (Dev)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to selected environments" }));
    fireEvent.click(within(screen.getByRole("table", { name: "Monthly reported activity by environment" })).getByRole("button", { name: "50" }));
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*50/);
    fireEvent.click(screen.getByRole("button", { name: "Back to environment comparison" }));
    expect(workspace().getByLabelText("Analysis from UTC")).toHaveValue("");
    expect(screen.getByLabelText("Temporary stage for Development")).toHaveValue("Dev");
    expect(screen.getByRole("checkbox", { name: "Production" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Clear environment selection" }));
    expect(screen.getByText(/Choose at least one environment/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Selected deployment credits")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Production" }));
    expect(screen.getByLabelText("Selected deployment credits")).toHaveTextContent("Total reported credits: 40");
    fireEvent.click(screen.getByRole("button", { name: "Reset comparison" }));
    expect(screen.getByLabelText("Selected deployment credits")).toHaveTextContent("Total reported credits: 90");
    expect(screen.getByLabelText("Temporary stage for Development")).toHaveValue("");
  }, 60000);
  it("starts with evidence, drills into environment/resource/feature, and clears local filters", async () => {
    await load(); mount();
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*90/);
    expect(screen.getByText(/55.6% of reported credits are nonbilled/)).toBeInTheDocument();
    expect(match).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("region", { name: "Consumption breakdown" })).getByRole("tab", { name: "Table" }));
    fireEvent.click(within(screen.getByRole("table", { name: "Consumption explorer breakdown" })).getByRole("button", { name: "Development" }));
    expect(screen.getByRole("tab", { name: "Workloads" })).toHaveAttribute("aria-selected", "true");
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*50/);
    openWorkload("Sample agent");
    expect(screen.getByRole("heading", { name: "Sample agent" })).toBeInTheDocument();
    expect(screen.getByLabelText("Explore consumption by")).toHaveValue("Feature");
    fireEvent.click(within(screen.getByRole("region", { name: "Consumption breakdown" })).getByRole("tab", { name: "Table" }));
    expect(screen.getByRole("table", { name: "Consumption explorer breakdown" })).toHaveTextContent("Answers");
    fireEvent.click(screen.getByRole("button", { name: "Reset consumption filters" }));
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*90/);
  });
  it("keeps funding separate and shows allocation as a snapshot, not summed consumption", async () => {
    await load(); await load(billing); mount();
    fireEvent.click(screen.getByRole("button", { name: "More filters" }));
    fireEvent.change(screen.getByLabelText("Consumption product"), { target: { value: "Copilot Studio" } });
    fireEvent.click(screen.getByRole("tab", { name: "Funding" }));
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*10/);
    expect(screen.getByText("Environment funding report")).toBeInTheDocument();
    expect(workspace().queryByLabelText("Consumption product")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(/Latest reported allocation snapshots/));
    expect(screen.getByRole("table", { name: "Latest reported allocation by billing scope" })).toHaveTextContent("500");
  });
  it("requires explicit inventory confirmation and compares schema candidates across environments", async () => {
    await load(); mount();
    fireEvent.click(screen.getByRole("button", { name: "Enrich with inventory" }));
    expect(screen.getByRole("button", { name: "Match current inventory" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("I confirm this report scope belongs to the connected inventory tenant"));
    fireEvent.click(screen.getByRole("button", { name: "Match current inventory" }));
    await waitFor(() => expect(match).toHaveBeenCalledOnce());
    await screen.findByText(/3 agent records read/);
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    const row = within(screen.getByRole("table", { name: "Reported workload credits" })).getByRole("row", { name: /Sample agent Development/ });
    fireEvent.click(within(row).getByRole("button", { name: "Sample agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Open workload analysis" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare deployments" }));
    expect(screen.getByRole("table", { name: "Monthly reported activity by environment" })).toHaveTextContent("Development");
    expect(screen.getByRole("table", { name: "Monthly reported activity by environment" })).toHaveTextContent("No reported activity");
    expect(within(screen.getByRole("table", { name: "Monthly reported activity by environment" })).getByRole("row", { name: /Staging/ })).toHaveTextContent("Not reported");
    fireEvent.click(within(screen.getByRole("table", { name: "Monthly reported activity by environment" })).getByRole("button", { name: "50" }));
    expect(screen.getByRole("tab", { name: "Workloads" })).toHaveAttribute("aria-selected", "true");
    expect(workspace().getByLabelText("Analysis from UTC")).toHaveValue("2026-10-25");
    expect(workspace().getByLabelText("Analysis through UTC")).toHaveValue("2026-10-31");
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*50/);
    expect(screen.getByLabelText("Explore consumption by")).toHaveValue("Feature");
    expect(screen.getByRole("region", { name: "Consumption timeline" })).toBeVisible();
    fireEvent.click(within(screen.getByRole("region", { name: "Consumption breakdown" })).getByRole("tab", { name: "Table" }));
    const breakdown = screen.getByRole("table", { name: "Consumption explorer breakdown" });
    expect(breakdown).toHaveTextContent("Answers");
    expect(breakdown).not.toHaveTextContent("Tools");
  });
  it("reconciles overlapping captures before charting and updates when captures arrive", async () => {
    await load(); mount();
    await act(() => load(`${header}\n2026-11-01,tenant-a,prod,Production,bot,Sample agent,Copilot Studio,Tools,2,1`));
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*53/);
  });
  it("surfaces invalid ranges and unmatched filters instead of inventing zeros", async () => {
    await load(); mount();
    fireEvent.change(screen.getByLabelText("Analysis from UTC"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("Analysis through UTC"), { target: { value: "2026-10-01" } });
    expect(screen.getByText(/start date must be on or before/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset consumption filters" }));
    fireEvent.change(screen.getByLabelText("Search consumption"), { target: { value: "missing-resource" } });
    expect(await screen.findByText(/No reported activity matches/)).toBeInTheDocument();
  });
  it("uses Auto by inclusive range and preserves manual granularity when filters change", async () => {
    await load(); mount();
    expect(screen.getByLabelText("Trend granularity")).toHaveValue("auto");
    expect(screen.getByRole("option", { name: "Auto · Daily" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Analysis from UTC"), { target: { value: "2026-10-01" } });
    expect(screen.getByRole("option", { name: "Auto · Weekly" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Trend granularity"), { target: { value: "month" } });
    fireEvent.change(screen.getByLabelText("Analysis from UTC"), { target: { value: "2026-11-01" } });
    expect(screen.getByLabelText("Trend granularity")).toHaveValue("month");
    fireEvent.click(within(screen.getByRole("region", { name: "Consumption timeline" })).getByRole("tab", { name: "Table" }));
    expect(screen.getByRole("table", { name: "Consumption timeline in credits" })).toHaveTextContent("2026-11 (partial)");
  });
  it("keeps historical entries and reported names separate from current inventory identities", async () => {
    await load(`${csv}\n2026-11-01,tenant-a,prod,Production,missing,Old workload,Copilot Studio,Answers,7,2`);
    match.mockResolvedValue({ ...inventory, agents: inventory.agents.map((agent) => ({ ...agent, name: "Renamed agent" })) });
    mount();
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    expect(screen.getByRole("table", { name: "Reported workload credits" })).toHaveTextContent("Report only");
    fireEvent.click(screen.getByRole("button", { name: "Enrich with inventory" }));
    fireEvent.click(screen.getByLabelText("I confirm this report scope belongs to the connected inventory tenant"));
    fireEvent.click(screen.getByRole("button", { name: "Match current inventory" }));
    await screen.findByText(/3 agent records read/);
    const table = screen.getByRole("table", { name: "Reported workload credits" });
    expect(table).toHaveTextContent("Current name: Renamed agent");
    expect(table).toHaveTextContent("Old workload");
    expect(table).toHaveTextContent("No current match");
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*99/);
    fireEvent.change(screen.getByLabelText("Inventory match"), { target: { value: "notFound" } });
    expect(table).not.toHaveTextContent("Sample agent");
    openWorkload("Old workload");
    expect(screen.getByRole("region", { name: "Workload identity" })).toHaveTextContent("does not establish deletion");
    expect(screen.queryByRole("button", { name: "Compare deployments" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Inspect original rows" }));
    expect(screen.getByRole("table", { name: "Original reported rows" })).toHaveTextContent("Old workload");
    expect(screen.getByRole("table", { name: "Original reported rows" })).toHaveTextContent("missing");
  });
  it("matches AppStudio names only through explicit managed-app inventory and keeps reported identity", async () => {
    await load(`${header},ScenarioName\n2026-11-01,tenant-a,dev,Development,app-id,CopilotStudio_AppStudio,Copilot Studio,Build,1,2,CopilotStudio_AppStudio`);
    matchApps.mockResolvedValue({ loadedAt: "2026-11-24T00:00:00Z", apps: [{ environmentId: "dev", resourceId: "app-id", name: "Current app" }], environments: [] });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Enrich with inventory" }));
    expect(screen.getByRole("button", { name: "Match AppStudio apps" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("I confirm this report scope belongs to the connected inventory tenant"));
    fireEvent.click(screen.getByRole("button", { name: "Match AppStudio apps" }));
    await screen.findByText(/1 app records read/);
    expect(match).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    const table = screen.getByRole("table", { name: "Reported workload credits" });
    expect(table).toHaveTextContent("Current name: Current app");
    expect(table).toHaveTextContent("Managed-app inventory");
    openWorkload("app-id");
    expect(screen.getByRole("region", { name: "Workload identity" })).toHaveTextContent("Reported name: CopilotStudio_AppStudio");
    expect(screen.getByRole("region", { name: "Workload identity" })).toHaveTextContent("Managed-app inventory name: Current app");
    expect(screen.queryByRole("button", { name: "Compare deployments" })).not.toBeInTheDocument();
  });
  it("keeps quick inspection in the list and restores expanded rows, filters and scroll after analysis", async () => {
    await load(`${header}\n${Array.from({ length: 30 }, (_, index) =>
      `2026-11-01,tenant-a,prod,Production,bot-${index},Agent ${index},Copilot Studio,Answers,${30 - index},0`).join("\n")}`);
    mount(false);
    expect(screen.getByRole("button", { name: "Period and view options" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    fireEvent.change(workspace().getByLabelText("Search consumption"), { target: { value: "Agent" } });
    fireEvent.change(screen.getByLabelText("Inventory match"), { target: { value: "notAttempted" } });
    fireEvent.click(screen.getByRole("button", { name: "Show more workloads" }));
    const list = screen.getByRole("region", { name: "Reported workload list" });
    Object.defineProperty(list, "scrollHeight", { configurable: true, value: 2000 });
    fireEvent.scroll(list, { target: { scrollTop: 180 } });
    fireEvent.click(within(list).getByRole("button", { name: "Agent 24" }));
    expect(screen.getByRole("table", { name: "Reported workload credits" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Agent 24" })).toHaveFocus();
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*465/);
    const inspector = screen.getByRole("complementary", { name: "Workload quick inspection" });
    fireEvent.click(within(inspector).getByRole("button", { name: "Next workload" }));
    expect(within(inspector).getByRole("heading", { name: "Agent 25" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Open workload analysis" }));
    expect(screen.queryByRole("table", { name: "Reported workload credits" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Agent 25" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Next workload" }));
    expect(screen.getByRole("heading", { name: "Agent 26" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Back to workloads" }));
    expect(screen.getByLabelText("Inventory match")).toHaveValue("notAttempted");
    expect(workspace().getByLabelText("Search consumption")).toHaveValue("Agent");
    expect(screen.getByRole("table", { name: "Reported workload credits" })).toHaveTextContent("Agent 29");
    expect(screen.getByRole("region", { name: "Reported workload list" }).scrollTop).toBe(180);
    fireEvent.keyDown(screen.getByRole("complementary", { name: "Workload quick inspection" }), { key: "Escape" });
    await waitFor(() => expect(within(list).getByRole("button", { name: "Agent 26" })).toHaveFocus());
    expect(screen.queryByRole("complementary", { name: "Workload quick inspection" })).not.toBeInTheDocument();
  });
  it("restores consumption filters, inventory and comparison state after switching to Funding and Overview", async () => {
    await load(); await load(billing); mount();
    fireEvent.change(workspace().getByLabelText("Trend granularity"), { target: { value: "week" } });
    await compareWorkload();
    expect(screen.getByRole("group", { name: "Environments in this comparison" })).toBeVisible();
    fireEvent.change(workspace().getByLabelText("Temporary stage for Development"), { target: { value: "Pilot" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Production" }));
    fireEvent.click(screen.getByRole("tab", { name: "Funding" }));
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*10/);
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    expect(screen.getByRole("region", { name: "Agent deployment comparison" })).toBeVisible();
    expect(workspace().getByLabelText("Temporary stage for Development")).toHaveValue("Pilot");
    expect(screen.getByRole("checkbox", { name: "Production" })).not.toBeChecked();
    expect(workspace().getByLabelText("Trend granularity")).toHaveValue("week");
    expect(match).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(workspace().getByLabelText("Consumption summary")).toHaveTextContent(/Total reported credits\s*90/);
    expect(screen.queryByRole("region", { name: "Agent deployment comparison" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    expect(screen.getByRole("region", { name: "Agent deployment comparison" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back to workload analysis" }));
    expect(screen.getByRole("region", { name: "Workload identity" })).toHaveTextContent("Development");
    fireEvent.click(screen.getByRole("button", { name: "Back to workloads" }));
    expect(screen.getByRole("table", { name: "Reported workload credits" })).toBeVisible();
  });
  it("keeps a safe return when a newer capture removes the inspected or analyzed workload", async () => {
    await load(); mount(false);
    fireEvent.click(screen.getByRole("tab", { name: "Workloads" }));
    fireEvent.click(within(screen.getByRole("table", { name: "Reported workload credits" })).getAllByRole("button", { name: "Sample agent" })[0]);
    const replacement = csv.replaceAll(",bot,Sample agent,", ",replacement,Replacement workload,");
    await act(async () => load(replacement));
    expect(screen.getByRole("complementary", { name: "Workload quick inspection" })).toHaveTextContent("Workload no longer in this list");
    expect(screen.queryByRole("button", { name: "Open workload analysis" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close workload inspection" }));
    fireEvent.click(within(screen.getByRole("table", { name: "Reported workload credits" })).getAllByRole("button", { name: "Replacement workload" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Open workload analysis" }));
    await act(async () => load(csv));
    expect(screen.queryByRole("region", { name: "Workload identity" })).not.toBeInTheDocument();
    expect(screen.getByText(/No reported activity matches this scope/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back to workloads" }));
    expect(screen.getByRole("table", { name: "Reported workload credits" })).toHaveTextContent("Sample agent");
  });
  it("creates a maker report from comparison without losing environment selections", async () => {
    await load(); mount(false);
    await compareWorkload();
    expect(screen.getByRole("group", { name: "Environments in this comparison" })).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "Production" }));
    const trigger = screen.getByRole("button", { name: "Create maker report" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("region", { name: "Selected report members" })).toHaveTextContent("Report members (3)");
    fireEvent.click(within(dialog).getByRole("button", { name: "Choose environments and dates" }));
    expect(within(dialog).getByRole("checkbox", { name: "Production · prod" })).not.toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Review maker report" }));
    expect(within(dialog).getByText("50", { selector: "dd" })).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByRole("checkbox", { name: "Production" })).not.toBeChecked();
    expect(screen.getByRole("region", { name: "Agent deployment comparison" })).toBeVisible();
  });
});
