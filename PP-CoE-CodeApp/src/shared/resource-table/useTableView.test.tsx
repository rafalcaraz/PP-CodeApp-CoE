import { createRecord, listRecords } from "../../test/configurationStore";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { configurationStore } from "../saved-configurations";
import { defaultView, type ViewColumn } from "./model";
import { useTableView } from "./useTableView";
const columns: ViewColumn<{ name: string }>[] = [{ id: "name", label: "Name", kind: "string", value: (row) => row.name }];
describe("acknowledged remote table preferences", () => {
  it("restores the requested view and serializes changes made while it loads", async () => {
    await configurationStore.save("table-view", "one", "one", { ...defaultView(columns), widths: { name: 240 } });
    const hook = renderHook(() => useTableView(columns, { key: "one" }));
    act(() => hook.result.current.change({ ...defaultView(columns), widths: { name: 360 } }));
    await waitFor(() => expect(hook.result.current.saving).toBe(false));
    expect(hook.result.current.view.widths.name).toBe(360);
    expect((await configurationStore.find("table-view", "one"))?.envelope?.value).toMatchObject({ widths: { name: 360 } });
  });
  it("keeps local edits visible on denied saves and refuses subsequent overwrites", async () => {
    const hook = renderHook(() => useTableView(columns, { key: "one" }));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    createRecord.mockRejectedValueOnce(new Error("Denied"));
    act(() => hook.result.current.change({ ...defaultView(columns), widths: { name: 360 } }));
    await waitFor(() => expect(hook.result.current.error).toContain("Denied"));
    expect(hook.result.current.view.widths.name).toBe(360);
    act(() => hook.result.current.change({ ...defaultView(columns), widths: { name: 400 } }));
    await waitFor(() => expect(hook.result.current.error).toContain("previous save failed"));
    expect(createRecord).toHaveBeenCalledTimes(1);
  });
  it("does not replace unsupported remote preferences with defaults after load errors", async () => {
    await configurationStore.save("table-view", "one", "one", { unsupported: true });
    const hook = renderHook(() => useTableView(columns, { key: "one" }));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.error).toContain("Unsupported remote");
    act(() => hook.result.current.change(defaultView(columns), true));
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(listRecords).toHaveBeenCalled();
  });
});
