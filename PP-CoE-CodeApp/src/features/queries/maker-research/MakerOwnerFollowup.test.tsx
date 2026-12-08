import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { lookupUser } = vi.hoisted(() => ({ lookupUser: vi.fn() }));
vi.mock("../../../data/userEnrichment", async (original) => ({ ...await original<typeof import("../../../data/userEnrichment")>(), lookupUser }));
import { MakerOwnerFollowup } from "./MakerOwnerFollowup";
import { researchResources } from "./model";

const maker = "11111111-1111-1111-1111-111111111111", other = "22222222-2222-2222-2222-222222222222";
const resources = (ownerId = maker) => researchResources([{
  name: "app", type: "microsoft.powerapps/canvasapps",
  properties: { environmentId: other, createdBy: maker, ownerId, displayName: "Owned resource" },
}], new Map());
function mount(ownerId = maker) {
  return render(<FluentProvider theme={webLightTheme}><MakerOwnerFollowup resources={resources(ownerId)} makerId={maker}
    columnViews={{}} defaultDraft={{ message: "Reusable review", signature: "Admin team" }}
    runId="run" environmentScope="selected environments" onNotice={vi.fn()} onError={vi.fn()} /></FluentProvider>);
}
beforeEach(() => { lookupUser.mockReset(); });
afterEach(cleanup);
describe("Maker-first owner follow-up", () => {
  it("does not resolve or contact another current owner for creator-only matches", () => {
    mount(other);
    expect(screen.getByText(/No matching resources are currently owned by this maker/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Prepare owner follow-up" })).not.toBeInTheDocument();
    expect(lookupUser).not.toHaveBeenCalled();
  });
  it.each([
    [{ ok: true, data: null }, "Could not locate a current user"],
    [{ ok: true, data: { id: maker, displayName: "Alex", upn: "alex@example.test" } }, "No reported mail address"],
    [{ ok: true, data: { id: maker, displayName: "Alex", mail: "alex@example.test", enabled: false } }, "Known disabled account"],
    [{ ok: false, error: "Permission denied" }, "Permission denied"],
  ])("blocks ineligible owner contact without fallback: %j", async (result, reason) => {
    lookupUser.mockResolvedValue(result);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Prepare owner follow-up" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Owner follow-ups" })).toHaveTextContent(reason));
    expect(screen.queryByLabelText("To (simulation only)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Simulate send all ready (0)" })).toBeDisabled();
  });
  it("ignores a cancelled late lookup and allows an explicit retry", async () => {
    let finish!: (value: { ok: true; data: { id: string; displayName: string; mail: string } }) => void;
    lookupUser.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Prepare owner follow-up" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel owner lookup" }));
    await act(async () => { finish({ ok: true, data: { id: maker, displayName: "Late", mail: "late@example.test" } }); });
    expect(screen.queryByLabelText("To (simulation only)")).not.toBeInTheDocument();
    lookupUser.mockResolvedValueOnce({ ok: true, data: { id: maker, displayName: "Alex", mail: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry owner lookup" }));
    expect(await screen.findByLabelText("To (simulation only)")).toHaveValue("alex@example.test");
    expect(screen.getByLabelText("Admin message")).toHaveValue("Reusable review");
    expect(lookupUser).toHaveBeenCalledTimes(2);
  });
});
