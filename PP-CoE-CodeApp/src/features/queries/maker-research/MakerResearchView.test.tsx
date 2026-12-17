import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { runRawQuery, lookupUser, searchUsersByEmail, listMakerResearchQueries, createMakerResearchQuery, downloadCsv } = vi.hoisted(() => ({
  runRawQuery: vi.fn(), lookupUser: vi.fn(), searchUsersByEmail: vi.fn(), listMakerResearchQueries: vi.fn(),
  createMakerResearchQuery: vi.fn(), downloadCsv: vi.fn(),
}));
vi.mock("../../../data/inventory", async (original) => ({
  ...await original<typeof import("../../../data/inventory")>(), runRawQuery,
  getEnvironmentNameMap: vi.fn().mockResolvedValue(new Map([
    ["22222222-2222-2222-2222-222222222222", "Default"], ["33333333-3333-3333-3333-333333333333", "Sandbox"],
  ])),
}));
vi.mock("../../../data/userEnrichment", async (original) => ({
  ...await original<typeof import("../../../data/userEnrichment")>(), lookupUser, searchUsersByEmail,
}));
vi.mock("../../../data/savedQueries", async (original) => ({
  ...await original<typeof import("../../../data/savedQueries")>(), listMakerResearchQueries, createMakerResearchQuery,
}));
vi.mock("../../../utils/csv", async (original) => ({ ...await original<typeof import("../../../utils/csv")>(), downloadCsv }));
import { MakerResearchView } from "./MakerResearchView";
import type { MakerResearchDefinition } from "../../../data/savedQueries";
import { DEFAULT_MESSAGE } from "./followup";

const maker = "11111111-1111-1111-1111-111111111111", environment = "22222222-2222-2222-2222-222222222222";
const secondEnvironment = "33333333-3333-3333-3333-333333333333";
const item = (n: number) => ({ name: `app-${n}`, type: "microsoft.powerapps/canvasapps", properties: {
  displayName: `Expense app ${n}`, environmentId: environment, createdBy: maker, ownerId: "other",
} });
const success = (items: unknown[], token?: string) => ({ ok: true, data: { items, skipToken: token, totalRecords: items.length } });
function mount(path = "/") { return render(<FluentProvider theme={webLightTheme}><MemoryRouter initialEntries={[path]}><MakerResearchView /></MemoryRouter></FluentProvider>); }
function click(name: string | RegExp) { fireEvent.click(screen.getByRole("button", { name })); }
function step(name: "Scope" | "Query" | "Findings" | "Follow-up") {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Investigation steps" })).getByRole("button", { name: new RegExp(`\\. ${name}$`) }));
}
function run() { step("Query"); click("Run investigation"); }
function queryFirst() { fireEvent.click(screen.getByRole("radio", { name: /Query-first discovery/ })); }
async function followUp() {
  await screen.findByRole("heading", { name: "Review findings" });
  click("Continue to follow-up");
}
function addEnvironment(id = environment) {
  fireEvent.change(screen.getByLabelText("Environment ID (GUID or Default-GUID)"), { target: { value: id } });
  fireEvent.click(screen.getByRole("button", { name: "Add environment" }));
}
function chooseScope() {
  fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: maker } });
  addEnvironment();
}
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  runRawQuery.mockReset(); searchUsersByEmail.mockReset();
  listMakerResearchQueries.mockResolvedValue([]);
  lookupUser.mockResolvedValue({ ok: true, data: null });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
describe("Maker Research", () => {
  it("discards the owner review on rerun even when the query and clock have not changed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    runRawQuery.mockResolvedValue(success([{ ...item(1), properties: { ...item(1).properties, ownerId: maker } }]));
    lookupUser.mockResolvedValue({ ok: true, data: { id: maker, displayName: "Alex", mail: "alex@example.test" } });
    mount(); addEnvironment();
    queryFirst();
    run();
    await followUp();
    await waitFor(() => expect(screen.getByRole("button", { name: "Prepare maker review" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Prepare maker review" }));
    await screen.findByLabelText("To (simulation only)");
    fireEvent.click(screen.getByRole("button", { name: "Simulate send" }));
    expect(screen.getByRole("region", { name: "Owner follow-ups" })).toHaveTextContent("1 simulated sent");
    click("Back to findings");
    await followUp();
    expect(screen.getByRole("region", { name: "Owner follow-ups" })).toHaveTextContent("1 simulated sent");
    expect(runRawQuery).toHaveBeenCalledOnce();
    run();
    await followUp();
    await waitFor(() => expect(screen.getByRole("button", { name: "Prepare maker review" })).toBeEnabled());
    expect(screen.queryByRole("region", { name: "Owner follow-ups" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To (simulation only)")).not.toBeInTheDocument();
  });
  it("runs query-first criteria without a maker predicate and requires every result page before owner review", async () => {
    const owner = "44444444-4444-4444-4444-444444444444";
    runRawQuery.mockResolvedValueOnce(success([{ ...item(1), properties: { ...item(1).properties, ownerId: owner } }], "next"))
      .mockResolvedValueOnce(success([{ ...item(2), properties: { ...item(2).properties, ownerId: owner } }]));
    lookupUser.mockImplementation(async (id: string) => ({ ok: true, data: { id, displayName: id === owner ? "Current owner" : "Creator", mail: `${id === owner ? "owner" : "creator"}@example.test` } }));
    mount(); chooseScope();
    queryFirst();
    expect(screen.queryByLabelText("Maker relationship")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Maker GUID or exact email \/ UPN/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Standard-harness agents" }));
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    const query = JSON.stringify(runRawQuery.mock.calls[0][0]);
    expect(query).toContain("properties.harness"); expect(query).toContain("Standard");
    expect(query).not.toContain(maker);
    expect(screen.getByRole("button", { name: "Continue to follow-up" })).toBeDisabled();
    expect(screen.queryByLabelText("Use loaded rows only (explicitly partial inventory)")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Select Expense app 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load all results" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue to follow-up" })).toBeEnabled());
    await followUp();
    fireEvent.click(screen.getByRole("button", { name: "Prepare maker review" }));
    await screen.findByLabelText("To (simulation only)");
    expect(screen.getByLabelText("To (simulation only)")).toHaveValue("owner@example.test");
    expect(screen.getByLabelText("Email preview")).toHaveTextContent("currently owned by you");
    expect(runRawQuery).toHaveBeenCalledTimes(2);
    expect(runRawQuery.mock.calls[1][1]).toEqual({ Top: 500, Skip: 1, SkipToken: "next" });
    step("Scope"); addEnvironment(secondEnvironment); step("Follow-up");
    expect(screen.queryByLabelText("To (simulation only)")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Follow-up workspace" })).getByText("The scope or query changed. Run the investigation again.")).toBeVisible();
  });
  it("keeps query-first Advanced aggregates inspection-only", async () => {
    runRawQuery.mockResolvedValueOnce(success([{ count_: 10 }]));
    mount(); addEnvironment();
    queryFirst();
    step("Query"); click("Customize query");
    fireEvent.click(screen.getByRole("tab", { name: "Advanced" }));
    fireEvent.change(screen.getByLabelText("Advanced clauses JSON"), { target: { value: '[{"$type":"count"}]' } });
    run();
    await screen.findByText("Advanced/custom output is not a verified resource list for email follow-up.");
    expect(screen.getByRole("button", { name: "Continue to follow-up" })).toBeDisabled();
    expect(lookupUser).not.toHaveBeenCalled();
  });
  it("requires environment selection, executes a maker-scoped query and provides friendly manual follow-up", async () => {
    runRawQuery.mockResolvedValueOnce(success([item(1)]));
    mount();
    expect(screen.getByRole("button", { name: "Continue to query" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Run investigation" })).not.toBeInTheDocument();
    addEnvironment();
    expect(screen.getByText("Enter a maker GUID or resolve an exact email / UPN.")).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: maker } });
    click("Continue to query");
    expect(screen.getByRole("heading", { name: "Review and run your query" })).toHaveFocus();
    click("Run investigation");
    await screen.findByRole("link", { name: "Expense app 1" });
    expect(screen.getByRole("heading", { name: "Review findings" })).toHaveFocus();
    expect(runRawQuery.mock.calls[0][1]).toEqual({ Top: 500, Skip: 0, SkipToken: "" });
    expect(JSON.stringify(runRawQuery.mock.calls[0][0])).toContain(maker);
    await followUp();
    expect(screen.getByLabelText("Email preview")).toHaveTextContent("created by you");
    fireEvent.click(screen.getByRole("button", { name: "Download resource CSV" }));
    expect(downloadCsv).toHaveBeenCalledWith("maker-resources-complete", expect.stringContaining("Expense app 1"));
    expect(downloadCsv.mock.calls[0][1]).not.toContain("microsoft.powerapps");
    expect(sessionStorage.length).toBe(0);
    expect(screen.queryByRole("button", { name: /Resource actions/ })).not.toBeInTheDocument();
  });
  it("runs an environment maker breakdown without a selected maker, then drills into one maker", async () => {
    runRawQuery.mockResolvedValueOnce(success([{ makerId: maker, resourceFamily: "Agents", resourceCount: 5 }]));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Makers in scope" }));
    addEnvironment();
    run();
    const makerButton = await screen.findByRole("button", { name: maker });
    expect(screen.getByRole("region", { name: "Maker resource breakdown" })).toHaveTextContent("5");
    expect(screen.getByRole("button", { name: "Continue to follow-up" })).toBeDisabled();
    fireEvent.click(makerButton);
    expect(screen.getByRole("heading", { name: "Review and run your query" })).toHaveFocus();
    step("Scope");
    expect(screen.getByLabelText(/Maker GUID or exact email \/ UPN/)).toHaveValue(maker);
    step("Findings");
    expect(screen.getByText(/Investigation changed - run again/)).toBeVisible();
  });
  it("does not display final aggregate counts before every page has loaded", async () => {
    runRawQuery.mockResolvedValueOnce(success([{ makerId: maker, resourceFamily: "Apps", resourceCount: 5 }], "next"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Makers in scope" }));
    addEnvironment();
    run();
    await screen.findByText("Load all aggregate pages before displaying final maker counts.");
    expect(screen.queryByRole("region", { name: "Maker resource breakdown" })).not.toBeInTheDocument();
  });
  it("requires explicit partial follow-up and invalidates output after a scope edit", async () => {
    runRawQuery.mockResolvedValueOnce(success([item(1)], "next"));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    await followUp();
    expect(screen.getByRole("button", { name: "Download resource CSV" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Use loaded rows only (explicitly partial inventory)"));
    expect(screen.getByLabelText("Email preview")).toHaveTextContent("Partial inventory");
    expect(screen.queryByRole("button", { name: "Prepare owner follow-up" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download resource CSV" }));
    expect(downloadCsv.mock.calls[0][0]).toBe("maker-resources-partial");
    step("Scope"); addEnvironment(secondEnvironment); step("Follow-up");
    expect(screen.queryByRole("button", { name: "Download resource CSV" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email preview")).not.toBeInTheDocument();
    step("Findings");
    expect(screen.getByRole("button", { name: "Load more" })).toBeDisabled();
  });
  it("resolves exact email candidates explicitly and retains GUID investigation on an identity miss", async () => {
    searchUsersByEmail.mockResolvedValueOnce({ ok: true, data: [
      { id: maker, displayName: "Alex A", mail: "alex@example.test" },
      { id: "33333333-3333-3333-3333-333333333333", displayName: "Alex B", mail: "alex@example.test" },
    ] });
    mount();
    fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve maker" }));
    fireEvent.click(await screen.findByRole("button", { name: /Alex A -/ }));
    expect(screen.getByText(/Alex A - alex@example.test/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: maker } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve maker" }));
    await screen.findByText(/Could not locate a current user/);
    addEnvironment();
    expect(screen.getByRole("button", { name: "Continue to query" })).toBeEnabled();
  });
  it("stays on Query after cancellation and ignores a late inventory result", async () => {
    let finish!: (value: ReturnType<typeof success>) => void;
    runRawQuery.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    mount(); chooseScope();
    addEnvironment(secondEnvironment);
    run();
    click("Cancel loading");
    await act(async () => { finish(success([item(9)])); });
    expect(screen.queryByRole("link", { name: "Expense app 9" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Review and run your query" })).toBeVisible();
  });
  it("keeps a failed initial query on Query and supports an explicit retry", async () => {
    runRawQuery.mockResolvedValueOnce({ ok: false, error: "Inventory unavailable" }).mockResolvedValueOnce(success([item(1)]));
    mount(); chooseScope(); run();
    expect(await screen.findByRole("alert")).toHaveTextContent("Inventory unavailable");
    expect(screen.getByRole("heading", { name: "Review and run your query" })).toBeVisible();
    click("Run investigation");
    expect(await screen.findByRole("link", { name: "Expense app 1" })).toBeVisible();
  });
  it("saves reusable email text with the query, never selected maker/environment bindings", async () => {
    createMakerResearchQuery.mockResolvedValueOnce({ id: "saved", revisionId: "rev", name: "Review" });
    mount(); chooseScope(); queryFirst();
    addEnvironment(secondEnvironment);
    step("Query"); click("Save reusable template");
    fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: "Review" } });
    fireEvent.change(screen.getByLabelText("Reusable admin message"), { target: { value: "Please review these resources." } });
    fireEvent.click(screen.getByRole("button", { name: "Save as new template" }));
    await waitFor(() => expect(createMakerResearchQuery).toHaveBeenCalledOnce());
    const payload = JSON.stringify(createMakerResearchQuery.mock.calls[0][0]);
    expect(payload).not.toContain(maker);
    expect(payload).not.toContain(environment);
    expect(payload).not.toContain(secondEnvironment);
    expect(payload).toContain("Please review these resources.");
    expect(createMakerResearchQuery.mock.calls[0][0].followup).toEqual({ message: "Please review these resources.", signature: "" });
    expect(payload).toContain('"source":"builder"');
  });
  it("restores family layouts and reusable text for another maker and clears them for a legacy template", async () => {
    const template: MakerResearchDefinition = {
      id: "layout", version: 1, name: "Saved layout", description: "", source: "builder",
      spec: { resourceTypes: ["microsoft.powerapps/canvasapps"], filters: [], orderField: "", orderDirection: "desc", limit: 500 },
      clauses: [], pageSize: 500, exercise: "resources", relationship: "createdBy", agentsOnly: false,
      createdAt: "", updatedAt: "",
      presentation: {
        All: { version: 1, columns: ["name"], widths: {} },
        Apps: { version: 1, columns: ["custom:flag", "name"], widths: { name: 240 }, sort: { id: "name", direction: "descending" },
          customColumns: [{ id: "custom:flag", path: "properties.flag", label: "Flag", kind: "boolean" }] },
        Flows: { version: 1, columns: ["state", "name"], widths: {} },
      },
      followup: { message: "Reusable review", signature: "Admin team" },
    };
    listMakerResearchQueries.mockResolvedValue([template, { ...template, id: "legacy", name: "Legacy query", presentation: undefined, followup: undefined }]);
    runRawQuery.mockResolvedValue(success([{ ...item(1), properties: { ...item(1).properties, flag: false } }]));
    mount("/?load=layout"); chooseScope();
    await screen.findByText("Saved layout");
    const otherMaker = "44444444-4444-4444-4444-444444444444";
    fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: otherMaker } });
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    expect(JSON.stringify(runRawQuery.mock.calls[0][0])).toContain(otherMaker);
    fireEvent.click(screen.getByRole("tab", { name: "Apps (1)" }));
    expect(within(screen.getByRole("region", { name: "Apps maker resources" })).getByLabelText("Flag column options")).toBeInTheDocument();
    await followUp();
    expect(screen.getByLabelText("Admin message")).toHaveValue("Reusable review");
    expect(screen.getByLabelText("Email preview")).toHaveTextContent("Flag");
    expect(screen.getByLabelText("Email preview")).toHaveTextContent("false");
    click("Back to findings");
    fireEvent.click(screen.getByRole("button", { name: "Save Findings setup as template" }));
    expect(screen.getByRole("dialog", { name: "Save reusable template" })).toBeVisible();
    createMakerResearchQuery.mockResolvedValueOnce(template);
    fireEvent.click(screen.getByRole("button", { name: "Save as new template" }));
    await waitFor(() => expect(createMakerResearchQuery).toHaveBeenCalledOnce());
    expect(createMakerResearchQuery.mock.calls[0][0].presentation.Apps).toMatchObject(template.presentation!.Apps!);
    await screen.findByText(/Reusable template saved:/);
    step("Scope"); click("Use a template"); click("Legacy query");
    run();
    await followUp();
    expect(screen.getByLabelText("Admin message")).toHaveValue(DEFAULT_MESSAGE);
    expect(screen.getByLabelText("Closing / team signature")).toHaveValue("");
    expect(screen.queryByLabelText("Flag column options")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email preview")).not.toHaveTextContent("Flag");
    expect(screen.getByLabelText("Email preview")).not.toHaveTextContent("Reusable review");
  });
  it("keeps the investigation draft separate from simulated outreach to the investigated current owner only", async () => {
    const otherOwner = "44444444-4444-4444-4444-444444444444";
    runRawQuery.mockResolvedValue(success([
      { ...item(1), properties: { ...item(1).properties, ownerId: maker } },
      { ...item(2), properties: { ...item(2).properties, ownerId: otherOwner } },
    ]));
    lookupUser.mockResolvedValue({ ok: true, data: { id: maker, displayName: "Alex", mail: "alex@example.test" } });
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    await followUp();
    fireEvent.change(screen.getByLabelText("Admin message"), { target: { value: "Default review text" } });
    fireEvent.click(screen.getByRole("button", { name: "Prepare owner follow-up" }));
    const queue = await screen.findByRole("region", { name: "Owner follow-ups" });
    await within(queue).findByLabelText("To (simulation only)");
    expect(within(queue).getByLabelText("Email preview")).toHaveTextContent("Expense app 1");
    expect(within(queue).getByLabelText("Email preview")).not.toHaveTextContent("Expense app 2");
    expect(within(queue).getByLabelText("Email preview")).toHaveTextContent("currently owned by you");
    expect(within(queue).getByLabelText("Admin message")).toHaveValue("Default review text");
    fireEvent.change(within(queue).getByLabelText("Admin message"), { target: { value: "Owner-specific edit" } });
    expect(within(screen.getByRole("region", { name: "Investigation follow-up" })).getByLabelText("Admin message")).toHaveValue("Default review text");
    expect(within(screen.getByRole("region", { name: "Investigation follow-up" })).getByLabelText("Email preview")).toHaveTextContent("Expense app 2");
    createMakerResearchQuery.mockResolvedValueOnce({ id: "owner-template", name: "Owner review", revisionId: "revision" });
    click("Save reusable template");
    fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: "Owner review" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as new template" }));
    await waitFor(() => expect(createMakerResearchQuery).toHaveBeenCalledOnce());
    const saved = JSON.stringify(createMakerResearchQuery.mock.calls[0][0]);
    expect(saved).toContain("Default review text");
    expect(saved).not.toContain("Owner-specific edit");
    expect(saved).not.toContain("alex@example.test");
    expect(saved).not.toContain(maker);
    expect(saved).not.toContain(otherOwner);
    expect(lookupUser).toHaveBeenCalledWith(maker);
    expect(lookupUser).not.toHaveBeenCalledWith(otherOwner);
    await screen.findByText(/Reusable template saved:/);
    fireEvent.click(within(queue).getByRole("button", { name: "Simulate send" }));
    expect(queue).toHaveTextContent("1 simulated sent");
    run();
    await followUp();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Owner follow-ups" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Prepare owner follow-up" })).toBeEnabled();
  });
  it("ignores an email lookup completed after switching to a different maker", async () => {
    let finish!: (value: { ok: true; data: { id: string; displayName: string }[] }) => void;
    searchUsersByEmail.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    mount();
    fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve maker" }));
    fireEvent.change(screen.getByLabelText(/Maker GUID or exact email \/ UPN/), { target: { value: maker } });
    await act(async () => { finish({ ok: true, data: [{ id: "33333333-3333-3333-3333-333333333333", displayName: "Previous person" }] }); });
    expect(screen.queryByText(/Previous person/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Maker GUID or exact email \/ UPN/)).toHaveValue(maker);
  });
  it("resets partial consent for a new run and surfaces rich-clipboard refusal", async () => {
    runRawQuery.mockResolvedValue(success([item(1)], "next"));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    await followUp();
    fireEvent.click(screen.getByLabelText("Use loaded rows only (explicitly partial inventory)"));
    vi.stubGlobal("ClipboardItem", undefined);
    fireEvent.click(screen.getByRole("button", { name: "Copy formatted email" }));
    await screen.findByText(/Email copy failed: Formatted copying is unavailable/);
    run();
    await waitFor(() => expect(runRawQuery).toHaveBeenCalledTimes(2));
    await followUp();
    await waitFor(() => expect(screen.getByLabelText("Use loaded rows only (explicitly partial inventory)")).not.toBeChecked());
    expect(screen.getByRole("button", { name: "Download resource CSV" })).toBeDisabled();
  });
  it("displays actual Advanced output without persisting result-table preferences or enabling email", async () => {
    runRawQuery.mockResolvedValueOnce(success([{ resourceCount: 4 }]));
    mount(); chooseScope();
    step("Query"); click("Customize query");
    fireEvent.click(screen.getByRole("tab", { name: "Advanced" }));
    fireEvent.change(screen.getByLabelText("Advanced clauses JSON"), { target: { value: '[{"$type":"count"}]' } });
    run();
    await screen.findByText("4");
    fireEvent.click(screen.getByLabelText("resourceCount column options"));
    fireEvent.click(screen.getByRole("button", { name: "Sort descending" }));
    expect(sessionStorage.length).toBe(0);
    expect(screen.getByRole("button", { name: "Continue to follow-up" })).toBeDisabled();
  });
  it("stops a canonical scan that repeats resources even when its continuation token changes", async () => {
    runRawQuery.mockResolvedValueOnce(success([item(1)], "first")).mockResolvedValueOnce(success([item(1)], "second"));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    fireEvent.click(screen.getByRole("button", { name: "Load all results" }));
    await screen.findByText(/Inventory remains incomplete: The connector returned no new resource identities/);
    expect(runRawQuery).toHaveBeenCalledTimes(2);
    expect(runRawQuery.mock.calls[1][1]).toEqual({ Top: 500, Skip: 1, SkipToken: "first" });
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    await followUp();
    expect(screen.getByRole("button", { name: "Download resource CSV" })).toBeDisabled();
  });
  it("shows 25 of 500 loaded resources, retains cross-page selection, and filters/exports the full loaded set", async () => {
    runRawQuery.mockResolvedValueOnce(success(Array.from({ length: 500 }, (_, n) => item(n + 1))));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    const table = screen.getByRole("region", { name: "Maker resources" });
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    expect(within(table).queryByRole("link", { name: "Expense app 26" })).not.toBeInTheDocument();
    expect(screen.getByText("Page 1 of 20 · 500 maker resources")).toBeInTheDocument();
    fireEvent.click(within(table).getByLabelText("Select Expense app 1"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(within(table).getByRole("link", { name: "Expense app 26" })).toBeInTheDocument();
    expect(within(table).queryByRole("link", { name: "Expense app 1" })).not.toBeInTheDocument();
    fireEvent.click(within(table).getByLabelText("Select Expense app 26"));
    await followUp();
    fireEvent.click(screen.getByLabelText("Use selected resources only (2)"));
    fireEvent.click(screen.getByRole("button", { name: "Download resource CSV" }));
    expect(downloadCsv.mock.calls[0][1].split("\r\n")).toHaveLength(3);
    expect(downloadCsv.mock.calls[0][1]).toContain("Expense app 1,");
    expect(downloadCsv.mock.calls[0][1]).toContain("Expense app 26,");
    click("Back to findings");
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(within(table).getByLabelText("Select Expense app 1")).toBeChecked();
    await followUp();
    fireEvent.click(screen.getByLabelText("Use selected resources only (2)"));
    fireEvent.click(screen.getByRole("button", { name: "Download resource CSV" }));
    expect(downloadCsv.mock.calls[1][1].split("\r\n")).toHaveLength(501);
    expect(downloadCsv.mock.calls[1][1]).toContain("Expense app 500");
    expect(within(screen.getByLabelText("Email preview")).getAllByRole("row")).toHaveLength(16);
    step("Scope");
    fireEvent.change(screen.getByRole("combobox", { name: "Search and select environments" }), { target: { value: "No matches" } });
    step("Findings");
    expect(screen.queryByText(/Investigation changed - run again/)).not.toBeInTheDocument();
    fireEvent.click(within(table).getByLabelText("Resource column options"));
    fireEvent.change(screen.getByLabelText("Resource filter value"), { target: { value: "Expense app 500" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filter" }));
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByRole("link", { name: "Expense app 500" })).toBeInTheDocument();
    expect(runRawQuery).toHaveBeenCalledOnce();
    expect(runRawQuery.mock.calls[0][1]).toEqual({ Top: 500, Skip: 0, SkipToken: "" });
    step("Query"); click("Customize query");
    expect(screen.getByLabelText("API batch size (1-500)")).toHaveValue(500);
  });
  it.each([0, 24, 25, 26])("handles display page boundaries with %i resources and resets a rerun", async (count) => {
    runRawQuery.mockResolvedValueOnce(success(Array.from({ length: count }, (_, n) => item(n + 1))));
    mount(); chooseScope();
    run();
    await screen.findByRole("region", { name: "Maker resources" });
    const table = screen.getByRole("region", { name: "Maker resources" });
    expect(within(table).getAllByRole("row")).toHaveLength(Math.min(25, count) + 1);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    if (count <= 25) {
      expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(within(table).getAllByRole("row")).toHaveLength(2);
      expect(within(table).getByRole("link", { name: "Expense app 26" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
      runRawQuery.mockResolvedValueOnce(success([item(1)]));
      run();
      await waitFor(() => expect(within(table).getByRole("link", { name: "Expense app 1" })).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    }
  });
  it("keeps the display page when more inventory loads and does not reset partial consent on page changes", async () => {
    runRawQuery.mockResolvedValueOnce(success(Array.from({ length: 26 }, (_, n) => item(n + 1)), "next"))
      .mockResolvedValueOnce(success([item(27)]));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    await followUp();
    fireEvent.click(screen.getByLabelText("Use loaded rows only (explicitly partial inventory)"));
    click("Back to findings");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await followUp();
    expect(screen.getByRole("button", { name: "Download resource CSV" })).toBeEnabled();
    expect(screen.getByLabelText("Use loaded rows only (explicitly partial inventory)")).toBeChecked();
    expect(runRawQuery).toHaveBeenCalledOnce();
    click("Back to findings");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByRole("link", { name: "Expense app 27" });
    expect(screen.getByRole("link", { name: "Expense app 26" })).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 2 · 27 maker resources")).toBeInTheDocument();
    expect(runRawQuery.mock.calls[1][1]).toEqual({ Top: 500, Skip: 26, SkipToken: "next" });
  });
  it("pages combined maker summaries and preserves selected environments in the maker drilldown", async () => {
    const makers = Array.from({ length: 26 }, (_, n) => `${(n + 1).toString(16).padStart(8, "0")}-4444-4444-4444-444444444444`);
    runRawQuery.mockResolvedValueOnce(success(makers.map((makerId) => ({ makerId, resourceFamily: "Apps", resourceCount: 1 }))))
      .mockResolvedValueOnce(success([]));
    mount(); chooseScope(); addEnvironment(secondEnvironment);
    fireEvent.click(screen.getByRole("button", { name: "Makers in scope" }));
    run();
    const table = await screen.findByRole("region", { name: "Maker resource breakdown" });
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    expect(within(table).queryByRole("button", { name: makers[25] })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(within(table).getByRole("button", { name: makers[25] }));
    run();
    await screen.findByRole("region", { name: "Maker resources" });
    const environmentClause = {
      $type: "where", FieldName: "tostring(properties.environmentId)", Operator: "in~",
      Values: [`'${environment}'`, `'${secondEnvironment}'`],
    };
    expect(runRawQuery.mock.calls[0][0]).toContainEqual(environmentClause);
    expect(runRawQuery.mock.calls[1][0]).toContainEqual(environmentClause);
    expect(JSON.stringify(runRawQuery.mock.calls[1][0])).toContain(makers[25]);
  });
  it("supports All environments for maker summaries while retaining explicit selections when toggled back", async () => {
    runRawQuery.mockResolvedValueOnce(success([]));
    mount(); chooseScope(); addEnvironment(secondEnvironment);
    fireEvent.click(screen.getByLabelText("All environments (explicit opt-in)"));
    fireEvent.click(screen.getByRole("button", { name: "Makers in scope" }));
    expect(screen.getByLabelText("All environments (explicit opt-in)")).toBeChecked();
    run();
    await screen.findByRole("region", { name: "Maker resource breakdown" });
    expect(JSON.stringify(runRawQuery.mock.calls[0][0])).not.toContain("tostring(properties.environmentId)");
    step("Scope");
    fireEvent.click(screen.getByLabelText("All environments (explicit opt-in)"));
    expect(screen.getByRole("button", { name: /Remove environment Default/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove environment Sandbox/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear selected environments" }));
    expect(screen.getByRole("button", { name: "Continue to query" })).toBeDisabled();
  });
  it("paginates Advanced results without changing ordinary query defaults or enabling email", async () => {
    runRawQuery.mockResolvedValueOnce(success(Array.from({ length: 26 }, (_, n) => ({ name: `Custom ${n + 1}` }))));
    mount(); chooseScope();
    step("Query"); click("Customize query");
    fireEvent.click(screen.getByRole("tab", { name: "Advanced" }));
    fireEvent.change(screen.getByLabelText("Advanced clauses JSON"), { target: { value: '[{"$type":"project","FieldList":["name"]}]' } });
    run();
    const table = await screen.findByRole("region", { name: "Projected / aggregate output" });
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    expect(within(table).queryByText("Custom 26")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(within(table).getByText("Custom 26")).toBeInTheDocument();
    expect(runRawQuery).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Continue to follow-up" })).toBeDisabled();
    expect(sessionStorage.length).toBe(0);
  });
  it("shows scoped family counts and tailored email/Findings columns while retaining cross-family selection", async () => {
    const agents = Array.from({ length: 16 }, (_, n) => ({
      name: `agent-${n}`, type: "microsoft.copilotstudio/agents",
      properties: { displayName: `Agent ${n}`, environmentId: environment, harness: n === 0 ? "" : "Standard" },
    }));
    const flows = Array.from({ length: 26 }, (_, n) => ({
      name: `flow-${n}`, type: "microsoft.powerautomate/cloudflows",
      properties: { displayName: `Flow ${n}`, environmentId: secondEnvironment, status: "Activated" },
    }));
    runRawQuery.mockResolvedValueOnce(success([...agents, ...flows, item(1)]));
    mount(); chooseScope(); addEnvironment(secondEnvironment);
    run();
    await followUp();
    const email = await screen.findByLabelText("Email preview");
    expect(email).toHaveTextContent("16 agents, 1 app, 26 flows, 0 Power Pages sites");
    expect(email).toHaveTextContent("across 2 environments containing these resources");
    expect(email).toHaveTextContent(`Default (${environment})`);
    expect(email).toHaveTextContent(`Sandbox (${secondEnvironment})`);
    expect(within(email).getByRole("region", { name: "Agents email resources" })).toHaveTextContent("Showing 15 of 16 agents");
    expect(within(email).getByRole("region", { name: "Flows email resources" })).toHaveTextContent("Showing 15 of 26 flows");
    expect(within(within(email).getByRole("region", { name: "Agents email resources" })).getAllByRole("row")).toHaveLength(16);
    expect(within(within(email).getByRole("region", { name: "Flows email resources" })).getAllByRole("row")).toHaveLength(16);
    click("Back to findings");
    fireEvent.click(screen.getByRole("tab", { name: "Agents (16)" }));
    const agentTable = screen.getByRole("region", { name: "Agents maker resources" });
    expect(within(agentTable).getByLabelText("Harness column options")).toBeInTheDocument();
    expect(within(agentTable).getByText("Not reported")).toBeInTheDocument();
    fireEvent.click(within(agentTable).getByLabelText("Select Agent 0"));
    fireEvent.click(screen.getByRole("tab", { name: "Flows (26)" }));
    const flowTable = screen.getByRole("region", { name: "Flows maker resources" });
    expect(within(flowTable).getByLabelText("State column options")).toBeInTheDocument();
    expect(within(flowTable).getAllByText("Activated")).toHaveLength(25);
    fireEvent.click(within(flowTable).getByLabelText("Select Flow 0"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(within(flowTable).getByRole("link", { name: "Flow 25" })).toBeInTheDocument();
    expect(runRawQuery).toHaveBeenCalledOnce();
    await followUp();
    fireEvent.click(screen.getByLabelText("Use selected resources only (2)"));
    expect(email).toHaveTextContent("1 agent, 0 apps, 1 flow, 0 Power Pages sites");
    expect(email).toHaveTextContent("Selected subset");
    click("Back to findings");
    fireEvent.click(screen.getByRole("tab", { name: "Agents (16)" }));
    expect(screen.getByLabelText("Select Agent 0")).toBeChecked();
    step("Scope"); addEnvironment("44444444-4444-4444-4444-444444444444"); step("Findings");
    expect(screen.queryByLabelText("Email preview")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy Agents clauses" })).toBeDisabled();
  });
  it("copies separate per-type KQL, clauses-only arrays and initial Options from the executed scope", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      runRawQuery.mockResolvedValueOnce(success([item(1)]));
      mount(); chooseScope(); addEnvironment(secondEnvironment);
      run();
      await screen.findByRole("link", { name: "Expense app 1" });
      fireEvent.click(screen.getByRole("tab", { name: "Agents (0)" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy Agents KQL" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      expect(writeText.mock.calls[0][0]).toContain("type in~ ('microsoft.copilotstudio/agents')");
      expect(writeText.mock.calls[0][0]).toContain(maker);
      expect(writeText.mock.calls[0][0]).toContain(environment);
      expect(writeText.mock.calls[0][0]).toContain(secondEnvironment);
      fireEvent.click(screen.getByRole("button", { name: "Copy Agents clauses" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
      const clauses = JSON.parse(writeText.mock.calls[1][0]);
      expect(Array.isArray(clauses)).toBe(true);
      expect(clauses[0]).toMatchObject({ FieldName: "type", Values: ["'microsoft.copilotstudio/agents'"] });
      expect(clauses.slice(1)).toEqual(runRawQuery.mock.calls[0][0]);
      fireEvent.click(screen.getByRole("button", { name: "Copy Agents Options" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
      expect(JSON.parse(writeText.mock.calls[2][0])).toEqual({ Top: 500, Skip: 0, SkipToken: "" });
      writeText.mockRejectedValueOnce(new Error("Clipboard permission denied"));
      fireEvent.click(screen.getByRole("button", { name: "Copy Agents clauses" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Resource query copy failed: Clipboard permission denied");
      expect(runRawQuery).toHaveBeenCalledOnce();
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
  it("keeps inspection non-modal, references the inspected resource while adding columns, and syncs email/CSV", async () => {
    runRawQuery.mockResolvedValueOnce(success([
      { ...item(1), properties: { ...item(1).properties, futureScore: 0 } },
      { ...item(2), properties: { ...item(2).properties, futureScore: 7, settings: { enabled: false } } },
    ]));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 2" });
    fireEvent.click(screen.getByRole("button", { name: "Inspect resource Expense app 2" }));
    const inspector = screen.getByRole("dialog", { name: "Resource inspector" });
    expect(inspector).not.toHaveAttribute("aria-modal", "true");
    expect(within(inspector).getByRole("button", { name: "Copy property path properties.futureScore" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Expense app 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    const reference = screen.getByLabelText("Column property reference");
    expect(reference).toHaveTextContent("Inspected resource - Expense app 2");
    fireEvent.click(within(reference).getByRole("button", { name: "Use property path properties.settings.enabled" }));
    expect(screen.getByLabelText("Custom property path")).toHaveValue("properties.settings.enabled");
    fireEvent.change(screen.getByLabelText("Custom column title"), { target: { value: "Enabled setting" } });
    fireEvent.click(screen.getByRole("button", { name: "Add column" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Close resource inspector" }));
    await followUp();
    const email = screen.getByLabelText("Email preview");
    expect(within(email).getByRole("columnheader", { name: "Enabled setting" })).toBeInTheDocument();
    expect(email).toHaveTextContent("false");
    fireEvent.click(screen.getByRole("button", { name: "Download resource CSV" }));
    expect(downloadCsv.mock.calls[0][1]).toContain("Enabled setting");
    expect(downloadCsv.mock.calls[0][1]).toContain("false");
    expect(downloadCsv.mock.calls[0][1]).not.toContain("futureScore");
    click("Back to findings");
    fireEvent.click(screen.getByRole("tab", { name: "Apps (2)" }));
    expect(screen.getByLabelText("Enabled setting column options")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "All resources (2)" }));
    expect(screen.getByLabelText("Enabled setting column options")).toBeInTheDocument();
    expect(runRawQuery).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
  });
  it("uses the first sorted displayed resource when none was inspected and preserves per-family email layouts", async () => {
    runRawQuery.mockResolvedValueOnce(success([
      { ...item(2), properties: { ...item(2).properties, futureScore: 2 } },
      { ...item(1), properties: { ...item(1).properties, futureScore: 1 } },
      { name: "flow-1", type: "microsoft.powerautomate/cloudflows", properties: { environmentId: environment, displayName: "Example flow", status: "Activated" } },
    ]));
    mount(); chooseScope();
    run();
    await screen.findByRole("link", { name: "Expense app 1" });
    fireEvent.click(screen.getByRole("tab", { name: "Apps (2)" }));
    fireEvent.click(screen.getByLabelText("Resource column options"));
    fireEvent.click(screen.getByRole("button", { name: "Sort ascending" }));
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    const reference = screen.getByLabelText("Column property reference");
    expect(reference).toHaveTextContent("Sample: first displayed resource - Expense app 1");
    fireEvent.click(within(reference).getByRole("button", { name: "Use property path properties.futureScore" }));
    fireEvent.change(screen.getByLabelText("Custom column title"), { target: { value: "Future score" } });
    fireEvent.click(screen.getByRole("button", { name: "Add column" }));
    fireEvent.click(screen.getByLabelText("App subtype"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await followUp();
    const email = screen.getByLabelText("Email preview");
    expect(within(within(email).getByRole("region", { name: "Apps email resources" })).getByRole("columnheader", { name: "Future score" })).toBeInTheDocument();
    expect(within(within(email).getByRole("region", { name: "Apps email resources" })).queryByRole("columnheader", { name: "App subtype" })).not.toBeInTheDocument();
    click("Back to findings");
    fireEvent.click(screen.getByRole("tab", { name: "Flows (1)" }));
    expect(screen.queryByLabelText("Future score column options")).not.toBeInTheDocument();
    await followUp();
    expect(within(within(email).getByRole("region", { name: "Flows email resources" })).getByRole("columnheader", { name: "State" })).toBeInTheDocument();
    click("Back to findings");
    fireEvent.click(screen.getByRole("tab", { name: "Apps (2)" }));
    expect(screen.getByLabelText("Future score column options")).toBeInTheDocument();
    expect(runRawQuery).toHaveBeenCalledOnce();
  });
});
