import { render, screen } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";

vi.mock("./features/cost-controls/CostControls", () => ({
  CostControls: () => <h1>Cost Controls workspace</h1>,
}));
vi.mock("./features/cost-management-api/CostManagementApiPlayground", () => ({
  CostManagementApiPlayground: () => <h1>Custom connector playground</h1>,
}));

describe("standalone app routes", () => {
  it.each(["/", "/cost-controls/reporting", "/cost-controls/management"])("opens the cost workspace at %s", async (path) => {
    render(<FluentProvider theme={webLightTheme}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></FluentProvider>);
    expect(await screen.findByRole("heading", { name: "Cost Controls workspace" })).toBeInTheDocument();
  });
  it("registers the custom connector playground", async () => {
    render(<FluentProvider theme={webLightTheme}><MemoryRouter initialEntries={["/cost-management-api"]}><AppRoutes /></MemoryRouter></FluentProvider>);
    expect(await screen.findByRole("heading", { name: "Custom connector playground" })).toBeInTheDocument();
  });
});
