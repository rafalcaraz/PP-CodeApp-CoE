import { createRecord, listRecords, records } from "../../test/configurationStore";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigurationView } from "./ConfigurationView";
import { browserConfigurations, configurationStore, importBrowserConfiguration } from "./data";

const query = { id: "q_legacy", name: "Legacy query", description: "", source: "raw", clauses: [{ $type: "count" }], createdAt: "2025-01-01", updatedAt: "2025-01-01" };
afterEach(cleanup);
function mount() {
  render(<FluentProvider theme={webLightTheme}><MemoryRouter><ConfigurationView /></MemoryRouter></FluentProvider>);
}
describe("Configuration management", () => {
  it("requires explicit tenant review before importing and retains originals on repeated imports", async () => {
    const original = JSON.stringify([query, null, { ...query, id: "invalid", pageSize: -1 }]);
    localStorage.setItem("ppcoe.savedQueries.v1", original);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Review browser import" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Review browser import" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Review browser import" }));
    const buttons = screen.getAllByRole("button", { name: "Import and verify" });
    expect(buttons).toHaveLength(3);
    expect(buttons.every((button) => button.hasAttribute("disabled"))).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(buttons[0]).toBeEnabled();
    expect(buttons[1]).toBeDisabled();
    expect(buttons[2]).toBeDisabled();
    fireEvent.click(buttons[0]);
    await screen.findByText(/Verified Legacy query in Dataverse/);
    await waitFor(() => expect(buttons[0]).toBeEnabled());
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(buttons[0]).toBeEnabled());
    expect(records.size).toBe(1);
    expect(localStorage.getItem("ppcoe.savedQueries.v1")).toBe(original);
  });
  it("lists, filters and confirms logical deletion without deleting browser originals", async () => {
    await configurationStore.save("query", query.id, query.name, query);
    mount();
    await screen.findByLabelText("Saved configurations");
    fireEvent.change(screen.getByLabelText("Search configurations"), { target: { value: "missing" } });
    expect(screen.getByText("No matching saved configurations.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search configurations"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Retained revisions/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete configuration" }));
    await screen.findByText("No matching saved configurations.");
    expect(await configurationStore.list()).toEqual([]);
    expect(records.size).toBe(2);
  });
  it("surfaces denied reads and preserves conflicting browser records", async () => {
    localStorage.setItem("ppcoe.savedQueries.v1", JSON.stringify([query]));
    const candidate = browserConfigurations().find((row) => row.key === query.id)!;
    await importBrowserConfiguration(candidate);
    await expect(importBrowserConfiguration({ ...candidate, value: { ...query, name: "Different" } })).rejects.toThrow("will not overwrite");
    expect(createRecord).toHaveBeenCalledTimes(1);
    listRecords.mockRejectedValueOnce(new Error("Access denied"));
    mount();
    await screen.findByText(/Access denied/);
    expect(localStorage.getItem("ppcoe.savedQueries.v1")).toContain("Legacy query");
  });
});
