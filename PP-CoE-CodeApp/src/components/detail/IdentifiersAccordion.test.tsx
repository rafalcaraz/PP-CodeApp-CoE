import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { IdentifiersAccordion } from "./IdentifiersAccordion";

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(() => {
  if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("IdentifiersAccordion", () => {
  it("copies each plain identifier independently while preserving missing and rich values", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<FluentProvider theme={webLightTheme}>
      <IdentifiersAccordion items={[
        { label: "App ID", value: "app-1" },
        { label: "Environment ID", value: "env-1" },
        { label: "Tenant ID", value: "" },
        { label: "Omitted", value: undefined },
        { label: "Details", value: <a href="#details">View details</a> },
      ]} />
    </FluentProvider>);
    expect(screen.queryByRole("button", { name: "Copy App ID" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Identifiers" }));
    expect(screen.queryByRole("button", { name: "Copy Tenant ID" })).not.toBeInTheDocument();
    expect(screen.getByText("\u2014")).toBeVisible();
    expect(screen.queryByText("Omitted")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View details" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Copy Environment ID" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Copied to clipboard.");
    expect(writeText).toHaveBeenLastCalledWith("env-1");
    fireEvent.click(screen.getByRole("button", { name: "Copy App ID" }));
    await waitFor(() => expect(screen.getAllByRole("status")).toHaveLength(2));
    expect(writeText).toHaveBeenLastCalledWith("app-1");
  });
});
