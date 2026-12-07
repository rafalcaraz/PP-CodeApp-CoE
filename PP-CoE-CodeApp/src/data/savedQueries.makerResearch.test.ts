import { describe, expect, it } from "vitest";
import { createRecord, listRecords, records } from "../test/configurationStore";
import { configurationStore } from "../shared/saved-configurations";
import { ResourceType } from "./inventory";
import type { Clause } from "../generated/models/PowerPlatformforAdminsV2Model";
import {
  createMakerResearchQuery, deleteMakerResearchQuery, isMakerResearchDefinition,
  listMakerResearchQueries, listSavedQueries, updateMakerResearchQuery,
  type MakerResearchInput,
} from "./savedQueries";

function input(overrides: Partial<MakerResearchInput> = {}): MakerResearchInput {
  return {
    name: "  Reusable resources  ", description: "  No investigation data  ", source: "builder",
    spec: { resourceTypes: [ResourceType.CanvasApp], filters: [], orderField: "", orderDirection: "desc", limit: 500 },
    clauses: [{ $type: "count" }], pageSize: 200, relationship: "createdBy", agentsOnly: false, exercise: "resources",
    ...overrides,
  };
}

describe("Maker Research verified template persistence", () => {
  it("round-trips reusable layouts/text while stripping row filters, actions and nested case metadata", async () => {
    const layout = {
      version: 1 as const, columns: ["select", "custom:detail", "name", "inspect"], widths: { name: 240, inspect: 100 },
      sort: { id: "name", direction: "ascending" as const },
      filters: { name: { op: "contains", value: "private-case" } },
      customColumns: [{ id: "custom:detail", path: "properties.detail", label: "Detail", kind: "string", sample: "private-case" }],
      recipient: "private-case",
    };
    const saved = await createMakerResearchQuery(input({
      presentation: { Apps: layout }, followup: { message: "Please review these resources.", signature: "Admin team", mail: "private-case" },
    } as unknown as Partial<MakerResearchInput>));
    expect(saved.presentation).toEqual({ Apps: {
      version: 1, columns: ["custom:detail", "name"], widths: { name: 240 }, sort: { id: "name", direction: "ascending" },
      customColumns: [{ id: "custom:detail", path: "properties.detail", label: "Detail", kind: "string" }],
    } });
    expect(saved.followup).toEqual({ message: "Please review these resources.", signature: "Admin team" });
    expect(isMakerResearchDefinition(saved)).toBe(true);
    expect(await listMakerResearchQueries()).toEqual([saved]);
    expect([...records.values()][0].payload).not.toContain("private-case");
    expect(isMakerResearchDefinition({ ...saved, presentation: { Apps: layout } })).toBe(false);
    expect(isMakerResearchDefinition({ ...saved, followup: { ...saved.followup, recipient: "private" } })).toBe(false);
    const updated = await updateMakerResearchQuery(saved.id, input({ presentation: saved.presentation, followup: { message: "Updated", signature: "" } }), saved.revisionId!);
    expect(updated?.followup?.message).toBe("Updated");
    expect(updated?.presentation).toEqual(saved.presentation);
  });

  it.each([
    { presentation: { Unknown: { version: 1, columns: [], widths: {} } } },
    { presentation: { Apps: { version: 1, columns: ["name"], widths: { name: -1 } } } },
    { presentation: { Flows: { version: 1, columns: ["name"], widths: {}, customColumns: [{ id: "bad", path: "", label: "" }] } } },
    { followup: { message: 42, signature: "" } },
  ])("rejects malformed reusable settings without writing: %j", async (settings) => {
    await expect(createMakerResearchQuery(input(settings as unknown as Partial<MakerResearchInput>))).rejects.toThrow("Invalid Maker Research");
    expect(createRecord).not.toHaveBeenCalled();
  });

  it("round-trips an editable Basic definition separately from ordinary query sources", async () => {
    const definition = await createMakerResearchQuery(input());
    expect(definition).toMatchObject({
      version: 1, name: "Reusable resources", description: "No investigation data", spec: input().spec,
      relationship: "createdBy", pageSize: 200,
    });
    expect(isMakerResearchDefinition(definition)).toBe(true);
    expect(await listMakerResearchQueries()).toEqual([definition]);
    expect(await listSavedQueries()).toEqual([]);
    expect([...records.values()][0].kind).toBe("maker-research-query");
    const previous = await configurationStore.find("maker-research-query", definition.id);
    expect(previous?.envelope?.value).not.toHaveProperty("revisionId");
    expect(localStorage.length).toBe(0);
  });

  it("preserves Advanced source without inferring a spec, including an unbound built-in summary", async () => {
    const definition = await createMakerResearchQuery(input({ source: "raw", clauses: [], exercise: "summary" }));
    expect(definition).not.toHaveProperty("spec");
    expect(await listMakerResearchQueries()).toEqual([definition]);
    expect(isMakerResearchDefinition({ ...definition, spec: input().spec })).toBe(false);
  });

  it("whitelists input and nested query fields instead of persisting case data", async () => {
    const base = input();
    const sensitive = { makerId: "private-maker", environmentId: "private-environment", email: "private@example.test",
      results: [{ secret: true }], message: "private-message", recipient: "private-recipient", tokens: "private-token" };
    const definition = await createMakerResearchQuery({
      ...base, ...sensitive, id: "injected", revisionId: "injected", version: 900,
      spec: { ...base.spec!, ...sensitive, filters: [{ field: "name", op: "contains", value: "demo", ...sensitive }] },
      clauses: [{ $type: "where", FieldName: "name", Operator: "contains", Values: ["'demo'"], ...sensitive }],
    } as unknown as MakerResearchInput);
    const payload = [...records.values()][0].payload;
    for (const value of Object.values(sensitive)) expect(payload).not.toContain(JSON.stringify(value));
    expect(definition.id).not.toBe("injected");
    expect(definition.version).toBe(1);
    expect(definition.spec?.filters).toEqual([{ field: "name", op: "contains", value: "demo" }]);
    expect(isMakerResearchDefinition({ ...definition, ...sensitive })).toBe(false);
    expect(isMakerResearchDefinition({ ...definition, spec: { ...definition.spec, ...sensitive } })).toBe(false);
    expect(isMakerResearchDefinition({ ...definition, clauses: [{ $type: "count", ...sensitive }] })).toBe(false);
  });

  it.each(["properties.createdBy", "tostring(properties['OWNERID'])", "(properties.environmentId == 'bound')"])(
    "rejects bound scope in Basic filters and expression-valued raw predicates: %s", async (field) => {
      const base = input();
      await expect(createMakerResearchQuery(input({
        spec: { ...base.spec!, filters: [{ field, op: "==", value: "bound" }] },
      }))).rejects.toThrow("Choose the maker, relationship and environment");
      await expect(createMakerResearchQuery(input({
        source: "raw", clauses: [{ $type: "where", FieldName: field, Operator: "==", Values: ["'bound'"] } as Clause],
      }))).rejects.toThrow("Remove createdBy, ownerId and environmentId");
      expect(createRecord).not.toHaveBeenCalled();
    },
  );

  it("rejects scope hidden in grouped conditions, aliases and nested subqueries", async () => {
    const base = input();
    await expect(createMakerResearchQuery(input({ spec: {
      ...base.spec!, conditions: { kind: "group", operator: "any", children: [
        { kind: "condition", filter: { field: "properties.ownerId", op: "==", value: "bound" } },
      ] },
    } }))).rejects.toThrow("Remove createdBy");
    await expect(createMakerResearchQuery(input({ source: "raw", clauses: [
      { $type: "extend", FieldName: "maker", Expression: "tostring(properties.createdBy)" },
    ] as unknown as Clause[] }))).rejects.toThrow("Remove createdBy");
    await expect(createMakerResearchQuery(input({ source: "raw", clauses: [{
      $type: "join", JoinKind: "inner", LeftColumnName: "name", RightColumnName: "name",
      RightTable: { TableName: "PowerPlatformResources", Clauses: [
        { $type: "where", FieldName: "properties.environmentId", Operator: "==", Values: ["'bound'"] },
      ] },
    }] as unknown as Clause[] }))).rejects.toThrow("Remove createdBy");
    expect(createRecord).not.toHaveBeenCalled();
  });

  it("validates clause and nested join structure without saving malformed inputs", async () => {
    for (const clauses of [[{ $type: "where" }], [{ $type: "unknown" }], [{
      $type: "join", JoinKind: "inner", LeftColumnName: "name", RightColumnName: "name", RightTable: {},
    }], [{
      $type: "join", JoinKind: "inner", LeftColumnName: "name", RightColumnName: "name",
      RightTable: { TableName: "PowerPlatformResources", Clauses: [{ $type: "take", TakeCount: -1 }] },
    }]]) {
      await expect(createMakerResearchQuery(input({ source: "raw", clauses: clauses as Clause[] }))).rejects.toThrow();
    }
    await expect(createMakerResearchQuery(input({ pageSize: 501 }))).rejects.toThrow("page size");
    await expect(createMakerResearchQuery(input({ spec: undefined }))).rejects.toThrow("builder specification");
    expect(createRecord).not.toHaveBeenCalled();
  });

  it("sanitizes nested join and aggregation metadata while retaining executable clauses", async () => {
    const definition = await createMakerResearchQuery(input({ source: "raw", clauses: [{
      $type: "join", JoinKind: "inner", LeftColumnName: "name", RightColumnName: "name",
      RightTable: { TableName: "PowerPlatformResources", recipient: "private", Clauses: [
        { $type: "summarize", SummarizeClauseExpression: { OperatorName: "count", FieldList: ["type"], results: ["private"] } },
      ] },
    }] as unknown as Clause[] }));
    expect(isMakerResearchDefinition(definition)).toBe(true);
    expect([...records.values()][0].payload).not.toContain("private");
  });

  it("updates only declared fields, preserves creation identity, and tombstones only the target", async () => {
    const first = await createMakerResearchQuery(input());
    const second = await createMakerResearchQuery(input());
    const next = await updateMakerResearchQuery(first.id, {
      ...input({ source: "raw", clauses: [], exercise: "summary", relationship: "ownerId", agentsOnly: true }),
      makerId: "private", createdAt: "replaced",
    } as unknown as MakerResearchInput, first.revisionId!);
    expect(next).toMatchObject({ id: first.id, createdAt: first.createdAt, relationship: "ownerId", agentsOnly: true });
    expect(next).not.toHaveProperty("spec");
    expect(next).not.toHaveProperty("makerId");
    expect(next?.revisionId).not.toBe(first.revisionId);
    await deleteMakerResearchQuery(first.id, next!.revisionId!);
    expect((await listMakerResearchQueries()).map((q) => q.id)).toEqual([second.id]);
    expect(records.size).toBe(4);
    expect(await updateMakerResearchQuery("missing", input(), "missing")).toBeNull();
    expect(await updateMakerResearchQuery(first.id, input(), next!.revisionId!)).toBeNull();
  });

  it("never advances a draft's revision on library refresh, and detects concurrent writes", async () => {
    const loaded = await createMakerResearchQuery(input());
    const results = await Promise.allSettled([
      updateMakerResearchQuery(loaded.id, input({ name: "First" }), loaded.revisionId!),
      updateMakerResearchQuery(loaded.id, input({ name: "Second" }), loaded.revisionId!),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const [current] = await listMakerResearchQueries();
    await expect(updateMakerResearchQuery(loaded.id, input(), loaded.revisionId!)).rejects.toThrow("changed after it was loaded");
    await expect(deleteMakerResearchQuery(loaded.id, loaded.revisionId!)).rejects.toThrow("changed after it was loaded");
    expect(await listMakerResearchQueries()).toEqual([current]);
  });

  it("surfaces denied reads, writes and failed verification without local fallback", async () => {
    listRecords.mockRejectedValueOnce(new Error("Access denied"));
    await expect(listMakerResearchQueries()).rejects.toThrow("Access denied");
    createRecord.mockRejectedValueOnce(new Error("Save denied"));
    await expect(createMakerResearchQuery(input())).rejects.toThrow("Save denied");
    createRecord.mockResolvedValueOnce(undefined);
    await expect(createMakerResearchQuery(input())).rejects.toThrow("verified");
    expect(records.size).toBe(0);
    expect(localStorage.length).toBe(0);
  });

  it("fails closed on unsupported or case-bearing records and leaves them untouched", async () => {
    const definition = await createMakerResearchQuery(input());
    const row = [...records.values()][0];
    const envelope = JSON.parse(row.payload);
    envelope.value.makerId = "bound";
    records.set(row.id, { ...row, payload: JSON.stringify(envelope) });
    await expect(listMakerResearchQueries()).rejects.toThrow("invalid or unsupported");
    await expect(updateMakerResearchQuery(definition.id, input(), definition.revisionId!)).rejects.toThrow("cannot be overwritten");
    expect(records.get(row.id)?.payload).toContain('"makerId":"bound"');
  });
});
