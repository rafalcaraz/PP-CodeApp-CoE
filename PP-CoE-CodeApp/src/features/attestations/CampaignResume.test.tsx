import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import type { AttestationCampaignView, CampaignSeed } from "@ppcoe/attestation-contract";
const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("./data", () => ({ attestation: { create } }));
import { CampaignResume } from "./CampaignResume";
const campaignId = "11111111-1111-4111-8111-111111111111", owner = "22222222-2222-4222-8222-222222222222";
const campaign: AttestationCampaignView = {
  campaignId, title: "Synthetic Preparing request", phase: "preparing", populationMode: "app-snapshot",
  capturedAt: "2026-01-01T00:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z", expectedItems: 1,
  scopeJson: '{"kind":"all"}', queryText: "",
};
const seed: CampaignSeed = {
  schemaVersion: 1, requestId: campaignId, tenantId: owner, title: campaign.title, instructions: "Review this.",
  capturedAt: campaign.capturedAt!, scope: { kind: "all" }, selection: "selected", inventoryComplete: true,
  resources: [{ id: "synthetic-app", name: "Synthetic app", type: "microsoft.powerapps/canvasapps",
    environmentId: campaignId, environmentName: "Example environment", ownerId: owner }],
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1024, 768));
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function(this: HTMLElement) {
    if (!this.isConnected || this.hidden || window.getComputedStyle(this).display === "none") return null;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.hidden || window.getComputedStyle(node).display === "none") return null;
    }
    return this.parentElement;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function show() {
  const resumed = vi.fn(), busy = vi.fn();
  render(<FluentProvider theme={webLightTheme}><CampaignResume campaign={campaign} disabled={false}
    onBusyChange={busy} onResumed={resumed} /></FluentProvider>);
  return { resumed, busy };
}
function file(value: CampaignSeed) {
  const result = new File([JSON.stringify(value)], "captured-request.json", { type: "application/json" });
  Object.defineProperty(result, "text", { value: async () => JSON.stringify(value) });
  return result;
}
it("loads and previews a captured file without writes, then explicitly resumes only that existing request", async () => {
  create.mockResolvedValue({ campaignId, phase: "active" });
  const user = userEvent.setup(), { resumed, busy } = show();
  await user.click(screen.getByRole("button", { name: "Resume from captured request" }));
  await user.upload(screen.getByLabelText("Captured request JSON"), file(seed));
  await screen.findByLabelText("Captured request preview");
  expect(create).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Resume this original campaign" }));
  await waitFor(() => expect(resumed).toHaveBeenCalledOnce());
  expect(create).toHaveBeenCalledWith(seed, expect.any(Function), { resumeOnly: true });
  expect(busy.mock.calls).toEqual([[true], [false]]);
});
it("rejects a different captured request before enabling any write", async () => {
  const user = userEvent.setup(); show();
  await user.click(screen.getByRole("button", { name: "Resume from captured request" }));
  await user.upload(screen.getByLabelText("Captured request JSON"), file({ ...seed, requestId: owner }));
  await screen.findByText(/does not match this campaign identity/);
  expect(screen.getByRole("button", { name: "Resume this original campaign" })).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
});
