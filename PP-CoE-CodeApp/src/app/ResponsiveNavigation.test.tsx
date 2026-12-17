import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../components/SideNav", () => ({
  SideNav: () => <nav aria-label="Primary"><Link to="/apps">Apps</Link></nav>,
}));
import { ResponsiveNavigation } from "./ResponsiveNavigation";

let narrow = true;
const listeners = new Set<() => void>();
beforeEach(() => {
  narrow = true;
  listeners.clear();
  vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 800));
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function(this: HTMLElement) {
    return this.isConnected && !this.hidden ? this.parentElement : null;
  });
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: query === "(max-width: 900px)" && narrow, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: () => true,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => { if (typeof listener === "function" && query === "(max-width: 900px)") listeners.add(listener as () => void); },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => { if (typeof listener === "function") listeners.delete(listener as () => void); },
  }));
});
afterEach(() => vi.restoreAllMocks());
function show() {
  render(<FluentProvider theme={webLightTheme}><MemoryRouter><ResponsiveNavigation /></MemoryRouter></FluentProvider>);
}
it("opens navigation from the keyboard, closes on Escape and returns to a usable trigger", async () => {
  const user = userEvent.setup();
  show();
  const trigger = screen.getByRole("button", { name: "Navigation" });
  trigger.focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await waitFor(() => expect(trigger).toHaveFocus());
});
it("closes after choosing a route and releases the modal on desktop resize", async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByRole("button", { name: "Navigation" }));
  await user.click(screen.getByRole("link", { name: "Apps" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await user.click(screen.getByRole("button", { name: "Navigation" }));
  act(() => { narrow = false; listeners.forEach((listener) => listener()); });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getAllByRole("navigation")).toHaveLength(1));
  expect(screen.getByRole("link", { name: "Apps" })).toHaveFocus();
  act(() => { narrow = true; listeners.forEach((listener) => listener()); });
  expect(screen.getByRole("button", { name: "Navigation" })).toHaveAttribute("aria-expanded", "false");
});
