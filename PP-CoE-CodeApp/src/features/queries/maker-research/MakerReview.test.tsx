import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { lookupUser, downloadCsv } = vi.hoisted(() => ({ lookupUser: vi.fn(), downloadCsv: vi.fn() }));
vi.mock("../../../data/userEnrichment", async (original) => ({ ...await original<typeof import("../../../data/userEnrichment")>(), lookupUser }));
vi.mock("../../../utils/csv", async (original) => ({ ...await original<typeof import("../../../utils/csv")>(), downloadCsv }));
import { MakerReview } from "./MakerReview";
import { researchResources } from "./model";
import type { ResearchViews } from "./resourceColumns";
const alex = "11111111-1111-1111-1111-111111111111", sam = "22222222-2222-2222-2222-222222222222";
const casey = "33333333-3333-3333-3333-333333333333", env = "44444444-4444-4444-4444-444444444444";
const raw = (id: string, createdBy: string, ownerId: string) => ({ name: id, type: "microsoft.powerapps/canvasapps",
  properties: { environmentId: env, displayName: id, createdBy, ownerId } });
const resources = researchResources([raw("Sam owned", alex, sam), raw("Alex owned", casey, alex)], new Map());
const notice = vi.fn(), error = vi.fn();
const view = (columnViews: ResearchViews = {}) => <FluentProvider theme={webLightTheme}>
  <MakerReview resources={resources} columnViews={columnViews} runId="fixture-run" environmentScope="selected environments" onNotice={notice} onError={error} />
</FluentProvider>;
const queue = () => screen.getByRole("region", { name: "Owner follow-ups" });
const email = () => within(queue()).getByLabelText("Email preview");
const simulateAll = async () => {
  fireEvent.click(within(queue()).getByRole("button", { name: "Simulate send all ready (2)" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Nothing will be sent");
  fireEvent.click(screen.getByRole("button", { name: "Confirm simulation" }));
  await waitFor(() => expect(queue()).toHaveTextContent("0 ready; 2 simulated sent"));
};
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); lookupUser.mockReset();
  lookupUser.mockImplementation(async (id: string) => ({ ok: true, data: { id, displayName: id === alex ? "Alex" : id === sam ? "Sam" : "Casey",
    mail: `${id === alex ? "alex" : id === sam ? "sam" : "casey"}@example.test` } }));
});
afterEach(cleanup);
describe("Query-first maker review and owner simulation", () => {
  it("isolates owner drafts, excludes creator-only appearances, and retains edits while navigating", async () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "Prepare maker review" }));
    await screen.findByLabelText("To (simulation only)");
    expect(lookupUser).toHaveBeenCalledTimes(3);
    expect(email()).toHaveTextContent("Alex owned");
    expect(email()).not.toHaveTextContent("Sam owned");
    expect(within(queue()).queryByRole("button", { name: "Casey" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Query-first maker roles" })).toHaveTextContent("creator only");
    fireEvent.change(within(queue()).getByLabelText("Admin message"), { target: { value: "Only Alex gets this message." } });
    fireEvent.click(within(queue()).getByRole("button", { name: "Next owner" }));
    expect(email()).toHaveTextContent("Sam owned");
    expect(email()).not.toHaveTextContent("Alex owned");
    expect(within(queue()).getByLabelText("Admin message")).not.toHaveValue("Only Alex gets this message.");
    fireEvent.click(within(queue()).getByRole("button", { name: "Download resource CSV" }));
    expect(downloadCsv.mock.calls[0][1]).toContain("Sam owned");
    expect(downloadCsv.mock.calls[0][1]).not.toContain("Alex owned");
    fireEvent.click(within(queue()).getByRole("button", { name: "Previous owner" }));
    expect(within(queue()).getByLabelText("Admin message")).toHaveValue("Only Alex gets this message.");
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });
  it("simulates bulk/individual sends idempotently and retires receipts after draft or column edits, even when reverted", async () => {
    const mounted = render(view());
    fireEvent.click(screen.getByRole("button", { name: "Prepare maker review" }));
    await screen.findByLabelText("To (simulation only)");
    await simulateAll();
    expect(within(queue()).getByRole("button", { name: "Simulate send" })).toBeDisabled();
    expect(notice).toHaveBeenLastCalledWith(expect.stringContaining("No email was sent"));
    fireEvent.change(within(queue()).getByLabelText("Admin message"), { target: { value: "Changed after simulation" } });
    expect(queue()).toHaveTextContent("1 ready; 1 simulated sent");
    fireEvent.click(within(queue()).getByRole("button", { name: "Simulate send" }));
    expect(queue()).toHaveTextContent("0 ready; 2 simulated sent");
    const columns: ResearchViews = { All: { version: 1, columns: ["name"], filters: {}, widths: {} } };
    mounted.rerender(view(columns));
    expect(queue()).toHaveTextContent("2 ready; 0 simulated sent");
    mounted.rerender(view());
    expect(queue()).toHaveTextContent("2 ready; 0 simulated sent");
    fireEvent.click(within(queue()).getByLabelText("Follow-up status"));
    fireEvent.click(screen.getByRole("option", { name: "Simulated sent" }));
    expect(within(queue()).queryByLabelText("Email preview")).not.toBeInTheDocument();
    expect(lookupUser).toHaveBeenCalledTimes(3);
  });
  it("exports unresolved resources and retries only failed identities without suppressing valid results", async () => {
    let samCalls = 0;
    lookupUser.mockImplementation(async (id: string) => id === casey ? { ok: true, data: null } : id === sam && samCalls++ === 0 ?
      { ok: false, error: "Directory permission unavailable" } : { ok: true, data: { id, displayName: id === alex ? "Alex" : "Sam", mail: `${id === alex ? "alex" : "sam"}@example.test` } });
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "Prepare maker review" }));
    await waitFor(() => expect(queue()).toHaveTextContent("1 ready; 0 simulated sent; 1 need attention"));
    fireEvent.click(screen.getByRole("button", { name: "Download identity exceptions (2)" }));
    expect(downloadCsv.mock.calls[0][1]).toContain("Directory permission unavailable");
    expect(downloadCsv.mock.calls[0][1]).toContain(casey);
    expect(downloadCsv.mock.calls[0][1]).not.toContain("deleted user");
    fireEvent.click(within(queue()).getByRole("button", { name: "Simulate send all ready (1)" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("1 other owner entries excluded");
    fireEvent.click(screen.getByRole("button", { name: "Confirm simulation" }));
    expect(queue()).toHaveTextContent("0 ready; 1 simulated sent; 1 need attention");
    fireEvent.click(screen.getByRole("button", { name: "Retry failed or pending identities (1)" }));
    await waitFor(() => expect(queue()).toHaveTextContent("1 ready; 1 simulated sent; 0 need attention"));
    expect(lookupUser).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("button", { name: "Download identity exceptions (1)" })).toBeEnabled();
  });
  it("cancels pending lookups without accepting their late results", async () => {
    let release!: () => void;
    lookupUser.mockImplementation(async (id: string) => {
      if (id === sam) await new Promise<void>((resolve) => { release = resolve; });
      return { ok: true, data: { id, displayName: id, mail: "fixture@example.test" } };
    });
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "Prepare maker review" }));
    await screen.findByRole("button", { name: "Cancel identity resolution" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel identity resolution" }));
    await act(async () => { release(); });
    expect(screen.getByRole("button", { name: "Retry failed or pending identities (1)" })).toBeEnabled();
    expect(within(queue()).getByRole("button", { name: /Simulate send all ready/ })).toBeDisabled();
    expect(screen.getByText(/review unfinished; pending or failed/)).toBeInTheDocument();
  });
});
