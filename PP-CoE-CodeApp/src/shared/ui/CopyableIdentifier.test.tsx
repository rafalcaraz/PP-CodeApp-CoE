import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { CopyableIdentifier } from "./CopyableIdentifier";

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});

function identifier(value: string) {
  return <FluentProvider theme={webLightTheme}>
    <CopyableIdentifier label="App ID" value={value} showLabel />
  </FluentProvider>;
}

describe("CopyableIdentifier", () => {
  it("shows a labeled identifier and copies only its exact value using the keyboard", async () => {
    const user = userEvent.setup({ writeToClipboard: false });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const value = "00000000-0000-0000-0000-000000000001";
    render(identifier(value));
    expect(screen.getByText("App ID:")).toBeVisible();
    expect(screen.getByText(value)).toBeVisible();
    const button = screen.getByRole("button", { name: "Copy App ID" });
    expect(button).not.toHaveTextContent("Copy App ID");
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("status")).toHaveTextContent("Copied to clipboard.");
    expect(writeText).toHaveBeenCalledWith(value);
  });

  it.each(["", "   "])("does not offer to copy a missing identifier (%j)", (value) => {
    render(identifier(value));
    expect(screen.getByText("\u2014")).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each(["denied", "unavailable"])("surfaces %s clipboard access without claiming success", async (failure) => {
    if (failure === "denied") {
      writeText.mockRejectedValue(new DOMException("Permission denied", "NotAllowedError"));
    } else {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    }
    render(identifier("app-1"));
    fireEvent.click(screen.getByRole("button", { name: "Copy App ID" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("copy it manually");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("app-1")).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy App ID" })).toBeEnabled();
  });

  it("clears feedback when navigating to another record and permits retry after failure", async () => {
    const { rerender } = render(identifier("app-1"));
    fireEvent.click(screen.getByRole("button", { name: "Copy App ID" }));
    await screen.findByRole("status");
    rerender(identifier("app-2"));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    writeText.mockRejectedValueOnce(new Error("Permission denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy App ID" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Copy App ID" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Copied to clipboard.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(writeText).toHaveBeenLastCalledWith("app-2");
  });
});
