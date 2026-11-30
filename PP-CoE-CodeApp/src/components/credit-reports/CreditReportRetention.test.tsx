import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreditReportRetention } from "./CreditReportRetention";

const { state, save, initialize } = vi.hoisted(() => ({
  state: { ready: true, enabled: false, busy: false, savedAt: undefined as string | undefined, error: undefined as string | undefined },
  save: vi.fn(), initialize: vi.fn(),
}));
vi.mock("../../shared/credit-reports", () => ({
  useCreditReportRetention: () => state,
  initializeCreditReportRetention: initialize,
  setCreditReportRetention: save,
}));
beforeEach(() => {
  state.enabled = false; state.error = undefined; state.savedAt = undefined;
  save.mockReset(); initialize.mockReset();
});
afterEach(cleanup);
const mount = () => render(<FluentProvider theme={webLightTheme}><CreditReportRetention /></FluentProvider>);

describe("Report storage controls", () => {
  it("warns about reload loss and requires consent before enabling browser retention", () => {
    mount();
    expect(screen.getByLabelText("Report storage")).toHaveTextContent("Session only - reports are lost on reload");
    fireEvent.click(screen.getByText("Report storage ·"));
    const enable = screen.getByRole("button", { name: "Enable browser retention" });
    expect(enable).toBeDisabled();
    fireEvent.click(screen.getByLabelText("I consent to keeping these tenant reports in this browser profile"));
    fireEvent.click(enable);
    expect(save).toHaveBeenCalledWith(true);
  });
  it("keeps storage errors visible without opening the disclosure", () => {
    state.error = "Saving reports failed.";
    mount();
    expect(screen.getByText("Saving reports failed.")).toBeVisible();
    expect(screen.getByLabelText("Report storage")).toHaveTextContent("Report storage needs attention");
  });
});
