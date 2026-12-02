import { describe, it, expect } from "vitest";
import { createRecord, listRecords, records, seedConfiguration } from "../test/configurationStore";
import {
  DEFAULT_TAB_ID, addTab, createDashboard, createDashboardFromTemplate, deleteTab, getDashboard, listDashboards,
  moveTileToTab, newId, newTileTemplate, normalizeDashboard, renameTab, reorderTabs, upsertTile,
  type Dashboard, type DashboardTile,
} from "./dashboards";
import { ResourceType } from "./inventory";

function tile(id: string, overrides: Partial<DashboardTile> = {}): DashboardTile {
  return { id, title: `Tile ${id}`, size: "medium", viz: { type: "kpi", kpiLabel: "Count" },
    spec: { resourceTypes: [ResourceType.CanvasApp], filters: [], orderField: "", orderDirection: "desc", limit: 1 }, ...overrides };
}
function legacyDashboard(id: string, tiles: DashboardTile[]): Dashboard {
  return { id, name: `Dashboard ${id}`, description: "", createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z", tiles };
}
describe("normalizeDashboard", () => {
  it("upgrades old app-consumption labels without changing IDs, layout or custom names", () => {
    const original = tile("app", { source: "credit-report", tabId: "app-build", title: "Managed app consumption breakdown",
      creditReport: { scope: "managed-apps", reportName: "FeatureDetailsPerResource", view: "table", dimension: "resource", metric: "billed" } });
    const custom = { ...original, id: "custom", title: "My app budget" };
    const unrelated = { ...original, id: "unrelated", creditReport: { ...original.creditReport!, scope: undefined } };
    const dashboard = { ...legacyDashboard("build-costs", [original, custom, unrelated]),
      tabs: [{ id: "app-build", name: "Managed app consumption" }, { id: "custom-tab", name: "My costs" }] };
    const normalized = normalizeDashboard(dashboard);
    expect(normalized.tabs).toEqual([{ id: "app-build", name: "App build costs" }, { id: "custom-tab", name: "My costs" }]);
    expect(normalized.tiles[0]).toEqual({ ...original, title: "Build creation cost by app" });
    expect(normalized.tiles[1]).toBe(custom);
    expect(normalized.tiles[2]).toBe(unrelated);
    expect(normalizeDashboard(normalized)).toBe(normalized);
  });
  it("backfills the default tab, rehomes orphan tiles and preserves normalized reference equality", () => {
    const normalized = normalizeDashboard(legacyDashboard("legacy", [tile("one"), tile("two", { tabId: "ghost" })]));
    expect(normalized.tabs).toEqual([{ id: DEFAULT_TAB_ID, name: "Overview" }]);
    expect(normalized.tiles.map((t) => t.tabId)).toEqual([DEFAULT_TAB_ID, DEFAULT_TAB_ID]);
    expect(normalizeDashboard(normalized)).toBe(normalized);
    expect(normalizeDashboard({ ...normalized, tabs: [{ id: "real", name: "Real" }] }).tiles[0].tabId).toBe("real");
  });
});
describe("dashboard acknowledged persistence", () => {
  it("returns empty without seeding, and a failed read is never interpreted as an empty tenant", async () => {
    expect(await listDashboards()).toEqual([]);
    listRecords.mockRejectedValueOnce(new Error("Access denied"));
    await expect(listDashboards()).rejects.toThrow("Access denied");
    expect(createRecord).not.toHaveBeenCalled();
  });
  it("normalizes imported legacy reads and persists the migrated tabs on the next write", async () => {
    await seedConfiguration("dashboard", legacyDashboard("legacy", [tile("one")]));
    const before = await getDashboard("legacy");
    expect(before?.tabs).toHaveLength(1);
    expect((await listDashboards())[0].tiles[0].tabId).toBe(DEFAULT_TAB_ID);
    await upsertTile("legacy", tile("two"));
    const next = await getDashboard("legacy");
    expect(next?.tiles.every((t) => t.tabId === DEFAULT_TAB_ID)).toBe(true);
    const tab = await addTab("legacy", "Lifecycle");
    expect(tab?.name).toBe("Lifecycle");
    expect((await getDashboard("legacy"))?.tabs?.map((t) => t.name)).toEqual(["Overview", "Lifecycle"]);
  });
  it("seeds a default tab, accepts layouts and rehomes missing template references", async () => {
    const blank = await createDashboard("New");
    expect(blank.tabs).toEqual([{ id: DEFAULT_TAB_ID, name: "Overview" }]);
    expect(blank.tiles).toEqual([]);
    const tabs = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
    const full = await createDashboardFromTemplate("Layout", "", { tabs, tiles: [tile("one", { tabId: "a" }), tile("two", { tabId: "b" })] });
    expect(full.tabs).toEqual(tabs);
    expect(full.tiles.map((t) => t.tabId)).toEqual(["a", "b"]);
    const fallback = await createDashboardFromTemplate("Fallback", "", { tiles: [tile("one")] });
    expect(fallback.tiles[0].tabId).toBe(DEFAULT_TAB_ID);
    const orphan = await createDashboardFromTemplate("Orphan", "", { tabs, tiles: [tile("one", { tabId: "ghost" })] });
    expect(orphan.tiles[0].tabId).toBe("a");
  });
  it("surfaces failed saves instead of returning a success-shaped dashboard", async () => {
    createRecord.mockRejectedValueOnce(new Error("Save denied"));
    await expect(createDashboard("Draft")).rejects.toThrow("Save denied");
    expect(records.size).toBe(0);
  });
});
describe("tab CRUD", () => {
  it("appends, defaults blank names, renames and reorders without silently dropping tabs", async () => {
    const dashboard = await createDashboard("D");
    const a = dashboard.tabs![0].id;
    const b = (await addTab(dashboard.id, "B"))!;
    const c = (await addTab(dashboard.id, " "))!;
    expect(c.name).toBe("New tab");
    await renameTab(dashboard.id, a, "Renamed");
    await renameTab(dashboard.id, b.id, " ");
    expect((await getDashboard(dashboard.id))?.tabs?.map((t) => t.name)).toEqual(["Renamed", "B", "New tab"]);
    await reorderTabs(dashboard.id, [c.id, a, b.id]);
    expect((await getDashboard(dashboard.id))?.tabs?.map((t) => t.id)).toEqual([c.id, a, b.id]);
    await reorderTabs(dashboard.id, [b.id]);
    expect((await getDashboard(dashboard.id))?.tabs?.map((t) => t.id)).toEqual([b.id, c.id, a]);
  });
  it("moves tiles only to valid tabs and retains tabs after a tile write", async () => {
    const dashboard = await createDashboard("D");
    const b = (await addTab(dashboard.id, "B"))!;
    await upsertTile(dashboard.id, tile("one", { tabId: dashboard.tabs![0].id }));
    await moveTileToTab(dashboard.id, "one", b.id);
    expect((await getDashboard(dashboard.id))?.tiles[0].tabId).toBe(b.id);
    expect(await moveTileToTab(dashboard.id, "one", "missing")).toBeNull();
    expect((await getDashboard(dashboard.id))?.tabs).toHaveLength(2);
  });
  it.each(["moveTilesToFirstRemaining", "deleteTiles"] as const)("deletes tab and handles tiles with mode %s", async (mode) => {
    const dashboard = await createDashboard("D");
    const a = dashboard.tabs![0].id;
    const b = (await addTab(dashboard.id, "B"))!.id;
    const c = (await addTab(dashboard.id, "C"))!.id;
    for (const [id, tabId] of [["a", a], ["b1", b], ["b2", b], ["c", c]]) await upsertTile(dashboard.id, tile(id, { tabId }));
    await deleteTab(dashboard.id, b, mode);
    const next = (await getDashboard(dashboard.id))!;
    expect(next.tabs?.map((t) => t.id)).toEqual([a, c]);
    expect(next.tiles.filter((t) => t.id.startsWith("b")).map((t) => t.tabId)).toEqual(mode === "deleteTiles" ? [] : [a, a]);
    await deleteTab(dashboard.id, a, "moveTilesToFirstRemaining");
    expect((await getDashboard(dashboard.id))?.tiles.every((t) => t.tabId === c)).toBe(true);
  });
  it("rejects last-tab deletion and unknown IDs without writing", async () => {
    const dashboard = await createDashboard("D");
    const before = records.size;
    expect(await deleteTab(dashboard.id, dashboard.tabs![0].id, "deleteTiles")).toBeNull();
    expect(await deleteTab(dashboard.id, "missing", "deleteTiles")).toBeNull();
    expect(records.size).toBe(before);
  });
});
it("keeps stable caller-supplied tab IDs and generates distinct new tile IDs", () => {
  expect(newTileTemplate("xyz").tabId).toBe("xyz");
  expect(newTileTemplate().tabId).toBeUndefined();
  expect(new Set(Array.from({ length: 50 }, () => newId("t"))).size).toBe(50);
});
