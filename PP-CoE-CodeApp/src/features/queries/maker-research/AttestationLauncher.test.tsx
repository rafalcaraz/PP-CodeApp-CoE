import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { MemoryRouter } from "react-router-dom";
import { AttestationOwnerAccessError } from "@ppcoe/attestation-contract/crud";
import type { CampaignSeed } from "@ppcoe/attestation-contract";
const mocks = vi.hoisted(() => ({ create: vi.fn(), tenant: vi.fn() }));
vi.mock("../../../shared/attestation", () => ({ attestation: { create: mocks.create }, attestationTenantId: mocks.tenant }));
vi.mock("../../../data/userEnrichment", () => ({ lookupUser: vi.fn() }));
vi.mock("../../../shared/resource-table", () => ({ ResourceTable: () => null }));
vi.mock("./discovery", () => ({
  resolveMakerIds: async (ids: string[], publish: (id: string, value: unknown) => void) => {
    for (const id of ids) publish(id, { status: "found", user: { id, displayName: "Example maker", enabled: true } });
  },
}));
import { AttestationLauncher } from "./AttestationLauncher";
import { researchResources } from "./model";
import type { AttestationSnapshot } from "./attestation";
beforeEach(() => {
  vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1024, 768));
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function(this: HTMLElement) {
    const style = window.getComputedStyle(this);
    if (!this.isConnected || this.hidden || style.position === "fixed" || style.display === "none") return null;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.hidden || window.getComputedStyle(node).display === "none") return null;
    }
    return this.parentElement;
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });
it("keeps role details collapsed and retains the exact frozen request when retrying", async () => {
  const owner = "11111111-1111-4111-8111-111111111111", environmentId = "22222222-2222-4222-8222-222222222222";
  const snapshot: AttestationSnapshot = {
    resources: researchResources([{ name: "example-app", type: "microsoft.powerapps/canvasapps",
      properties: { displayName: "Example app", environmentId, ownerId: owner } }], new Map()),
    scope: { allEnvironments: false, environmentIds: [environmentId], makerId: owner,
      relationship: "ownerId", agentsOnly: false, exercise: "resources" },
    capturedAt: "2026-01-01T00:00:00.000Z", selected: false, batchSize: 100,
    authoredDefinitionJson: '{"source":"builder"}', boundClausesJson: '[{"$type":"where"}]', kql: "resources",
  };
  mocks.tenant.mockResolvedValue(owner);
  const details = '{"error":{"code":"0x80042f09","message":"Synthetic owner access failure"}}';
  mocks.create.mockImplementation(async (seed: CampaignSeed) => {
    throw new AttestationOwnerAccessError({
      campaignId: seed.requestId, ownerObjectId: owner, ownerUserId: environmentId, acknowledged: 0, total: 1,
    }, details);
  });
  const user = userEvent.setup();
  render(<FluentProvider theme={webLightTheme}><MemoryRouter><AttestationLauncher snapshot={snapshot} disabled={false} /></MemoryRouter></FluentProvider>);
  await user.click(screen.getByRole("button", { name: "Create attestation" }));
  await user.type(await screen.findByRole("textbox", { name: "Campaign title" }), "Synthetic campaign");
  await user.click(screen.getByRole("button", { name: "Create campaign and assignments" }));
  expect(await screen.findByText(/Example maker cannot receive an assignment yet/)).toBeInTheDocument();
  const disclosure = screen.getByText("Technical details").closest("details")!;
  expect(disclosure).not.toHaveAttribute("open");
  expect(screen.getByText(details)).not.toBeVisible();
  await user.click(screen.getByText("Technical details"));
  expect(screen.getByText(details)).toBeVisible();
  const request = mocks.create.mock.calls[0][0];
  expect(screen.getByRole("textbox", { name: "Campaign title" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Retry creation" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
  expect(mocks.create.mock.calls[1][0]).toEqual(request);
});
