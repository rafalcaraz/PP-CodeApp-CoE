import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../data/inventory", () => ({ listEnvironments: mocks.list }));
import { EnvironmentPicker } from "./EnvironmentPicker";

beforeEach(() => {
  mocks.list.mockReset();
  mocks.list.mockResolvedValue({ ok: true, data: [
    { id: "env-first", displayName: "First environment" },
    { id: "env-later-page", displayName: "Last environment" },
  ] });
});
function show(onChange = vi.fn()) {
  render(<FluentProvider theme={webLightTheme}><EnvironmentPicker value="env-first" onChange={onChange} /></FluentProvider>);
  return onChange;
}
it("searches the complete environment list by name or ID without changing scope until selection", async () => {
  const user = userEvent.setup();
  const changed = show();
  const picker = screen.getByRole("combobox", { name: "Environment" });
  await waitFor(() => expect(picker).toBeEnabled());
  await user.click(picker);
  await user.type(picker, "later-page");
  expect(changed).not.toHaveBeenCalled();
  expect(screen.queryByRole("option", { name: /First environment/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: /Last environment/ }));
  expect(changed).toHaveBeenLastCalledWith("env-later-page");
  await user.click(picker);
  await user.click(screen.getByRole("option", { name: "All environments" }));
  expect(changed).toHaveBeenLastCalledWith(undefined);
});
it("shows a visible error and retry rather than treating a failed load as an empty tenant", async () => {
  const user = userEvent.setup();
  mocks.list.mockResolvedValueOnce({ ok: false, error: "Directory is unavailable" });
  show();
  expect(await screen.findByText(/Couldn't load environments. Directory is unavailable/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry environments" }));
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  await user.click(screen.getByRole("combobox", { name: "Environment" }));
  expect(await screen.findByRole("option", { name: /Last environment/ })).toBeInTheDocument();
});
it("opens from the keyboard and cancels a search with Escape without changing scope or losing focus", async () => {
  const user = userEvent.setup();
  const changed = show();
  const picker = screen.getByRole("combobox", { name: "Environment" });
  await waitFor(() => expect(picker).toBeEnabled());
  picker.focus();
  await user.keyboard("{ArrowDown}later-page");
  expect(screen.getByRole("option", { name: /Last environment/ })).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(picker).toHaveValue("First environment");
  expect(picker).toHaveFocus();
  expect(changed).not.toHaveBeenCalled();
});
