import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { ResourceTable } from "./ResourceTable";
import type { ViewColumn } from "./model";
import { retainSourceRecord } from "../record-properties";

interface Row { id: string; name: string; count: number }
const columns: ViewColumn<Row>[] = [
  { id: "name", label: "Name", value: (row) => row.name },
  { id: "count", label: "Count", value: (row) => row.count, kind: "number", defaultVisible: false },
];
const rows = [{ id: "1", name: "Zulu", count: 20 }, { id: "2", name: "Alpha", count: 3 }];
function table(items = rows) {
  return <FluentProvider theme={webLightTheme}>
    <ResourceTable columns={columns} rows={items} getRowId={(row) => row.id} label="Records" persistence={{ key: "test-view", storage: "session" }} />
  </FluentProvider>;
}
beforeEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});
describe("ResourceTable interactions", () => {
  it("explains disabled export for unavailable views and empty results", () => {
    const view = render(<ResourceTable columns={columns} rows={rows} getRowId={(row) => row.id}
      label="Blocked export" exportDisabled exportDisabledReason="Run the current query before exporting." />);
    expect(screen.getByRole("button", { name: "Export current view" })).toHaveAccessibleDescription("Run the current query before exporting.");
    view.rerender(<ResourceTable columns={columns} rows={[]} getRowId={(row) => row.id} label="Empty export" />);
    expect(screen.getByRole("button", { name: "Export current view" })).toHaveAccessibleDescription("No matching rows to export. Change the filters or load data first.");
  });
  it("provides the first sorted displayed row to an optional property reference and reports/restores chosen columns", () => {
    const changed = vi.fn();
    const result = render(<FluentProvider theme={webLightTheme}>
      <ResourceTable columns={columns} rows={rows} getRowId={(row) => row.id} label="Reference records"
        onViewChange={changed} renderColumnReference={(sample, choosePath) =>
          <div><span>Sample record: {sample?.name || "none"}</span><button onClick={() => choosePath("count")}>Use count path</button></div>} />
    </FluentProvider>);
    fireEvent.click(screen.getByLabelText("Name column options"));
    fireEvent.click(screen.getByText("Sort ascending"));
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.getByLabelText("Column property reference")).toHaveTextContent("Sample record: Alpha");
    fireEvent.click(screen.getByText("Use count path"));
    expect(screen.getByLabelText("Custom property path")).toHaveValue("count");
    fireEvent.change(screen.getByLabelText("Custom column title"), { target: { value: "Extra count" } });
    fireEvent.click(screen.getByText("Add column", { selector: "button" }));
    const view = changed.mock.calls.at(-1)?.[0];
    expect(view.customColumns[0]).toMatchObject({ path: "count", label: "Extra count" });
    result.unmount();
    render(<FluentProvider theme={webLightTheme}><ResourceTable columns={columns} rows={rows} getRowId={(row) => row.id}
      label="Reference records" initialView={view} /></FluentProvider>);
    expect(screen.getByLabelText("Extra count column options")).toBeInTheDocument();
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Alpha");
    expect(sessionStorage.length).toBe(0);
  });
  it("uses the chosen numeric type for a custom column", () => {
    render(table());
    fireEvent.click(screen.getByText("Columns", { selector: "button" }));
    fireEvent.click(screen.getByText("Add custom column"));
    fireEvent.change(screen.getByLabelText("Custom property path"), { target: { value: "count" } });
    fireEvent.change(screen.getByLabelText("Custom column title"), { target: { value: "Custom count" } });
    fireEvent.click(screen.getByLabelText("Custom column value type"));
    fireEvent.click(screen.getByText("Number", { exact: true }));
    fireEvent.click(screen.getByText("Add column", { selector: "button" }));
    fireEvent.click(screen.getByText("Done"));
    fireEvent.click(screen.getByLabelText("Custom count column options"));
    fireEvent.click(screen.getByText("Sort ascending"));
    expect(screen.getAllByRole("row", { hidden: true })[1]).toHaveTextContent("Alpha");
    expect(JSON.parse(sessionStorage.getItem("test-view")!).customColumns[0].kind).toBe("number");
  });
  it("adds a custom raw property, filters it, restores its definition, and edits/removes it", async () => {
    const items = rows.map((row, index) => retainSourceRecord({ ...row }, { properties: { logicalName: index === 0 ? "fixture_alpha" : "fixture_beta" } }));
    const result = render(table(items));
    fireEvent.click(screen.getByText("Columns", { selector: "button" }));
    fireEvent.click(screen.getByText("Add custom column"));
    fireEvent.change(screen.getByLabelText("Custom property path"), { target: { value: "properties.logicalName" } });
    fireEvent.change(screen.getByLabelText("Custom column title"), { target: { value: "Solution schema" } });
    fireEvent.click(screen.getByText("Add column", { selector: "button" }));
    fireEvent.click(screen.getByText("Done"));
    expect(screen.getByText("fixture_alpha")).toBeInTheDocument();
    expect(screen.getByText("fixture_beta")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Solution schema column options"));
    fireEvent.change(screen.getByLabelText("Solution schema filter value"), { target: { value: "alpha" } });
    fireEvent.click(screen.getByText("Apply filter"));
    expect(screen.queryByText("fixture_beta")).not.toBeInTheDocument();
    const stored = JSON.parse(sessionStorage.getItem("test-view")!);
    expect(stored.customColumns).toEqual([expect.objectContaining({ path: "properties.logicalName", label: "Solution schema", kind: "string" })]);
    expect(sessionStorage.getItem("test-view")).not.toContain("fixture_beta");
    result.unmount();
    render(table(items));
    expect(screen.getByText("fixture_alpha")).toBeInTheDocument();
    expect(screen.queryByText("fixture_beta")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Columns", { selector: "button" }));
    fireEvent.click(screen.getByLabelText("Edit Solution schema"));
    fireEvent.change(screen.getByLabelText("Custom column title"), { target: { value: "Custom logical name" } });
    fireEvent.click(screen.getByText("Save custom column"));
    fireEvent.click(screen.getByLabelText("Remove column Custom logical name"));
    fireEvent.click(screen.getByText("Done"));
    expect(screen.queryByLabelText("Custom logical name column options")).not.toBeInTheDocument();
    expect(screen.getByText("Zulu")).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem("test-view")!).customColumns).toEqual([]);
  });
  it("reports invalid custom paths and duplicate paths without dropping existing custom columns", () => {
    render(table());
    fireEvent.click(screen.getByText("Columns", { selector: "button" }));
    fireEvent.click(screen.getByText("Add custom column"));
    fireEvent.change(screen.getByLabelText("Custom property path"), { target: { value: "properties..logicalName" } });
    fireEvent.click(screen.getByText("Add column", { selector: "button" }));
    expect(screen.getByText(/Enter a dot-separated property path/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Custom property path"), { target: { value: "properties.logicalName" } });
    fireEvent.click(screen.getByText("Add column", { selector: "button" }));
    fireEvent.click(screen.getByText("Add custom column"));
    fireEvent.change(screen.getByLabelText("Custom property path"), { target: { value: "properties.logicalName" } });
    fireEvent.click(screen.getByText("Add column", { selector: "button" }));
    expect(screen.getByText(/This property already has a custom column/)).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem("test-view")!).customColumns).toHaveLength(1);
  });
  it("supports returned column aliases that collide with Object property names", async () => {
    const user = userEvent.setup();
    render(<FluentProvider theme={webLightTheme}>
      <ResourceTable columns={[{ id: "constructor", label: "Alias", value: (row: Row) => row.name }]}
        rows={rows} getRowId={(row) => row.id} label="Aliases" />
    </FluentProvider>);
    expect(screen.getByRole("columnheader")).toHaveStyle({ width: "200px", flexBasis: "200px" });
    await user.click(screen.getByRole("button", { name: "Alias column options" }));
    await user.type(screen.getByRole("textbox", { name: "Alias filter value" }), "alpha");
    await user.click(screen.getByRole("button", { name: "Apply filter" }));
    expect(screen.queryByText("Zulu")).not.toBeInTheDocument();
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });
  it("adds, reorders, resizes and restores optional columns, then resets defaults", async () => {
    const user = userEvent.setup();
    const result = render(table());
    await user.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.getByRole("button", { name: "Columns" })).toHaveAttribute("aria-expanded", "true");
    await user.click(await screen.findByLabelText("Count"));
    await user.click(screen.getByLabelText("Move Count earlier"));
    fireEvent.change(screen.getByLabelText("Count width"), { target: { value: "320" } });
    await user.click(screen.getByText("Done"));
    expect(screen.getAllByRole("columnheader", { hidden: true })[0]).toHaveTextContent("Count");
    expect(screen.getAllByRole("columnheader", { hidden: true })[0]).toHaveStyle({ width: "320px" });
    result.unmount();
    render(table());
    expect(screen.getAllByRole("columnheader", { hidden: true })[0]).toHaveTextContent("Count");
    expect(screen.getAllByRole("columnheader", { hidden: true })[0]).toHaveStyle({ width: "320px" });
    await user.click(screen.getByText("Reset view"));
    expect(screen.getAllByRole("columnheader", { hidden: true })).toHaveLength(1);
    expect(screen.getAllByRole("columnheader", { hidden: true })[0]).toHaveTextContent("Name");
  });
  it("retains sorting/filtering as rows arrive and keeps controls available at zero matches", async () => {
    const user = userEvent.setup();
    const result = render(table());
    await user.click(screen.getByRole("button", { name: "Name column options" }));
    await user.click(screen.getByRole("button", { name: "Sort ascending" }));
    expect(within(screen.getAllByRole("row")[1]).getByText("Alpha")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Name column options" }));
    await user.type(screen.getByRole("textbox", { name: "Name filter value" }), "new");
    await user.click(screen.getByRole("button", { name: "Apply filter" }));
    expect(screen.getByText(/No matching loaded rows/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Columns" })).toBeEnabled();
    result.rerender(table([...rows, { id: "3", name: "New arrival", count: 4 }]));
    expect(screen.getByText("New arrival")).toBeInTheDocument();
    expect(screen.queryByText("Zulu")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear column filters" }));
    expect(screen.getByText("Zulu")).toBeInTheDocument();
  });
  it("does not overwrite malformed preferences until Reset and surfaces storage write failures", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem("test-view", "{bad");
    render(table());
    expect(screen.getByRole("alert")).toHaveTextContent("could not be restored");
    await user.click(screen.getByRole("button", { name: "Name column options" }));
    await user.click(screen.getByRole("button", { name: "Sort ascending" }));
    expect(sessionStorage.getItem("test-view")).toBe("{bad");
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    await user.click(screen.getByRole("button", { name: "Reset view" }));
    expect(screen.getByRole("alert")).toHaveTextContent("could not be saved: quota");
    write.mockRestore();
    await user.click(screen.getByRole("button", { name: "Reset view" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem("test-view")!).sort).toBeUndefined();
  });
});
