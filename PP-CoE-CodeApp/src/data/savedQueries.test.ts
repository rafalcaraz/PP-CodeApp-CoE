import { describe, it, expect } from "vitest";
import { createRecord, listRecords, records } from "../test/configurationStore";
import { createSavedQuery, deleteSavedQuery, getSavedQuery, listSavedQueries, updateSavedQuery, type SavedQueryInput } from "./savedQueries";
import type { Clause } from "../generated/models/PowerPlatformforAdminsV2Model";
import { ResourceType, type QuerySpec } from "./inventory";
import { configurationStore } from "../shared/saved-configurations";

function baseInput(overrides: Partial<SavedQueryInput> = {}): SavedQueryInput {
  return {
    name: "All canvas apps", description: "Every canvas app in the tenant", source: "builder",
    spec: { resourceTypes: [ResourceType.CanvasApp], filters: [], orderField: "", orderDirection: "desc", limit: 500 } as QuerySpec,
    clauses: [{ $type: "where" } as unknown as Clause], ...overrides,
  };
}
describe("saved query acknowledged Dataverse CRUD", () => {
  it("starts empty and never automatically imports unscoped browser data", async () => {
    localStorage.setItem("ppcoe.savedQueries.v1", '{"valuable":"unrecognized"}');
    expect(await listSavedQueries()).toEqual([]);
    expect(localStorage.getItem("ppcoe.savedQueries.v1")).toBe('{"valuable":"unrecognized"}');
    expect(createRecord).not.toHaveBeenCalled();
  });
  it("creates and reads a verified row, trimming names and preserving query snapshots", async () => {
    const query = await createSavedQuery(baseInput({ name: "  Hello  " }));
    expect(query.id).toMatch(/^q_/);
    expect(query.name).toBe("Hello");
    expect(query.createdAt).toBeTruthy();
    expect(await getSavedQuery(query.id)).toEqual(JSON.parse(JSON.stringify(query)));
    expect(await listSavedQueries()).toHaveLength(1);
    expect((await createSavedQuery(baseInput({ name: " " }))).name).toBe("Untitled query");
  });
  it("preserves source semantics and IDs on revision, without editing query favorites", async () => {
    const query = await createSavedQuery(baseInput({ favorite: true }));
    const spec = { ...query.spec!, limit: 200 };
    const next = await updateSavedQuery(query.id, { spec, clauses: [{ $type: "count" } as Clause], pageSize: 200 });
    expect(next).toMatchObject({ id: query.id, createdAt: query.createdAt, spec, pageSize: 200 });
    expect((await getSavedQuery(query.id))?.favorite).toBe(true);
    expect((await updateSavedQuery(query.id, { source: "raw" }))?.spec).toBeUndefined();
    const raw = await createSavedQuery(baseInput({ source: "raw" }));
    expect(raw.spec).toBeUndefined();
  });
  it("sorts by update time, preserves a blank patch name and handles unknown IDs", async () => {
    const first = await createSavedQuery(baseInput({ name: "first" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await createSavedQuery(baseInput({ name: "second" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await updateSavedQuery(first.id, { name: " ", description: "Changed" }))?.name).toBe("first");
    expect((await listSavedQueries()).map((q) => q.id)).toEqual([first.id, second.id]);
    expect(await updateSavedQuery("unknown", { name: "No" })).toBeNull();
  });
  it("deletes only the targeted configuration while preserving retained revisions", async () => {
    const first = await createSavedQuery(baseInput());
    const second = await createSavedQuery(baseInput());
    await deleteSavedQuery(first.id);
    expect((await listSavedQueries()).map((q) => q.id)).toEqual([second.id]);
    expect(records.size).toBe(3);
  });
  it("keeps a loaded draft's revision fixed when the library refreshes", async () => {
    const loaded = await createSavedQuery(baseInput());
    const previous = await configurationStore.find("query", loaded.id);
    await configurationStore.save("query", loaded.id, loaded.name,
      { ...loaded, clauses: [{ $type: "count" }] }, previous);
    await listSavedQueries();
    await expect(updateSavedQuery(loaded.id, { clauses: loaded.clauses }, loaded.revisionId))
      .rejects.toThrow("changed after it was loaded");
    expect((await getSavedQuery(loaded.id))?.clauses).toEqual([{ $type: "count" }]);
  });
  it("surfaces read/write failures and never treats failed reads as empty", async () => {
    listRecords.mockRejectedValueOnce(new Error("Access denied"));
    await expect(listSavedQueries()).rejects.toThrow("Access denied");
    createRecord.mockRejectedValueOnce(new Error("Save denied"));
    await expect(createSavedQuery(baseInput())).rejects.toThrow("Save denied");
  });
  it("does not clobber malformed or unsupported remote payloads", async () => {
    const query = await createSavedQuery(baseInput());
    const record = [...records.values()][0];
    records.set(record.id, { ...record, schemaVersion: 999 });
    await expect(listSavedQueries()).rejects.toThrow("unsupported");
    expect(records.get(record.id)?.schemaVersion).toBe(999);
    expect(query.id).toBeTruthy();
  });
});
