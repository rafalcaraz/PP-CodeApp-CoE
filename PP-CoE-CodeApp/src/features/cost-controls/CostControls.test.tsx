import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { costControlsRoutes } from "./index";

vi.mock("./PowerPlatformCredits", () => ({
  PowerPlatformCredits: () => <div>Admins V2 credit reports</div>,
}));

describe("CoE credit report routes", () => {
  it.each(["/cost-controls", "/cost-controls/power-platform"])("retains %s without MAC tabs", async (path) => {
    render(<FluentProvider theme={webLightTheme}><MemoryRouter initialEntries={[path]}>
      <Suspense fallback="Loading"><Routes>{costControlsRoutes()}</Routes></Suspense>
    </MemoryRouter></FluentProvider>);
    expect(await screen.findByRole("heading", { name: "Power Platform credit reports" })).toBeInTheDocument();
    expect(screen.getByText("Admins V2 credit reports")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Management" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Reporting" })).not.toBeInTheDocument();
  });
});
