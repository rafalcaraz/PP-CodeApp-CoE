import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvironmentScopePicker } from "./EnvironmentScopePicker";

const first = "11111111-1111-1111-1111-111111111111", second = "22222222-2222-2222-2222-222222222222";
const names = new Map([[first, "Production"], [second, "Sandbox"]]);
function mount(onChange = vi.fn()) {
  function Wrapper() {
    const [selected, setSelected] = useState([first]);
    return <EnvironmentScopePicker environments={names} selected={selected} onChange={(ids) => { setSelected(ids); onChange(ids); }} />;
  }
  render(<FluentProvider theme={webLightTheme}><Wrapper /></FluentProvider>);
  return onChange;
}
afterEach(cleanup);
describe("Research environment selection", () => {
  it("searches by name and ID while retaining and individually removing selections", async () => {
    const user = userEvent.setup(), changed = mount();
    const search = screen.getByRole("combobox", { name: "Search and select environments" });
    await user.click(search); await user.type(search, "sandbox");
    expect(screen.queryByRole("menuitemcheckbox", { name: /Production/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove environment Production/ })).toBeInTheDocument();
    expect(changed).not.toHaveBeenCalled();
    await user.click(screen.getByRole("menuitemcheckbox", { name: /Sandbox/ }));
    expect(changed).toHaveBeenLastCalledWith([first, second]);
    await user.clear(search); await user.type(search, first);
    expect(screen.getByRole("menuitemcheckbox", { name: /Production/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove environment Sandbox/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Remove environment Production/ }));
    expect(changed).toHaveBeenLastCalledWith([second]);
  });
  it("validates manual Default IDs, deduplicates selected IDs and supports clearing the selection", async () => {
    const user = userEvent.setup(), changed = mount();
    const manual = screen.getByLabelText("Environment ID (GUID or Default-GUID)");
    await user.type(manual, "invalid");
    expect(screen.getByRole("button", { name: "Add environment" })).toBeDisabled();
    await user.clear(manual); await user.type(manual, `Default-${second}`);
    await user.click(screen.getByRole("button", { name: "Add environment" }));
    expect(changed).toHaveBeenLastCalledWith([first, `default-${second}`]);
    fireEvent.change(manual, { target: { value: `{${first}}` } });
    await user.click(screen.getByRole("button", { name: "Add environment" }));
    expect(changed).toHaveBeenLastCalledWith([first, `default-${second}`]);
    await user.click(screen.getByRole("button", { name: "Clear selected environments" }));
    expect(changed).toHaveBeenLastCalledWith([]);
    expect(screen.getByText(/0 selected/)).toBeInTheDocument();
  });
});
