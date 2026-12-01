import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { FeatureFlagsProvider } from "../../featureFlags";
import { SettingsView } from "./SettingsView";

describe("SettingsView", () => {
  beforeEach(() => localStorage.clear());

  it("ignores the retired assistant preference and keeps other feature toggles working", () => {
    localStorage.setItem("ppcoe.featureFlag.copilotStudioAssistant", "true");
    render(
      <FluentProvider theme={webLightTheme}>
        <FeatureFlagsProvider>
          <SettingsView />
        </FeatureFlagsProvider>
      </FluentProvider>,
    );

    expect(screen.queryByRole("switch", { name: /CoE Assistant/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/floating CoE Assistant/i)).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Agent skills viewer" })).toBeChecked();
    const zones = screen.getByRole("switch", { name: /Zones/ });
    expect(zones).not.toBeChecked();
    fireEvent.click(zones);
    expect(zones).toBeChecked();
    expect(localStorage.getItem("ppcoe.featureFlag.zones")).toBe("true");
  });
});
