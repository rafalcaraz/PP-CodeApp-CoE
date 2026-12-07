import { beforeEach, describe, expect, it, vi } from "vitest";
import { createConfigurationStore, type ConfigurationRecord } from "./store";

const tenantId = "00000000-0000-0000-0000-000000000001";
const userId = "00000000-0000-0000-0000-000000000002";
const otherUser = "00000000-0000-0000-0000-000000000003";
let records: Map<string, ConfigurationRecord>;
const transport = {
  scope: vi.fn(async () => ({ tenantId, userId })),
  list: vi.fn(async () => [...records.values()]),
  get: vi.fn(async (id: string) => records.get(id) ?? null),
  create: vi.fn(async (row: ConfigurationRecord) => {
    if (records.has(row.id)) throw new Error("Duplicate primary key");
    records.set(row.id, structuredClone(row));
  }),
};
beforeEach(() => { records = new Map(); vi.clearAllMocks(); transport.scope.mockResolvedValue({ tenantId, userId }); });
describe("acknowledged immutable configuration revisions", () => {
  it("keeps research definitions distinct by kind and enforces existing identity safeguards", async () => {
    const store = createConfigurationStore(transport);
    await store.save("query", "same", "Query", { ordinary: true });
    const research = await store.save("maker-research-query", "same", "Research", { version: 1 });
    expect((await store.find("query", "same"))?.record.id).not.toBe(research.record.id);
    expect((await store.find("maker-research-query", "same"))?.envelope?.value).toEqual({ version: 1 });
    transport.scope.mockResolvedValue({ tenantId, userId: otherUser });
    expect(await store.find("maker-research-query", "same")).toBeUndefined();
    await expect(store.save("maker-research-query", "same", "Research", {}, research)).rejects.toThrow("different scope");
    transport.scope.mockResolvedValue({ tenantId: otherUser, userId });
    expect(await store.list()).toEqual([]);
    await expect(store.save("maker-research-query", "same", "Research", {}, research)).rejects.toThrow("different scope");
  });
  it("atomically rejects concurrent revisions without losing the winner or caller's value", async () => {
    const store = createConfigurationStore(transport);
    const initial = await store.save("query", "q", "Query", { id: "q", clauses: [] });
    const results = await Promise.allSettled([
      store.save("query", "q", "Query", { id: "q", clauses: [1] }, initial),
      store.save("query", "q", "Query", { id: "q", clauses: [2] }, initial),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const winner = results.find((result) => result.status === "fulfilled");
    expect((await store.list())[0].envelope?.value).toEqual(winner?.value.envelope?.value);
  });
  it("read-verifies creates, makes repeated imports idempotent and acknowledges deletion", async () => {
    const store = createConfigurationStore(transport);
    const row = await store.save("dashboard", "d", "Dashboard", { id: "d", tabs: [], tiles: [] });
    await store.save("dashboard", "d", "Dashboard", { id: "d", tabs: [], tiles: [] });
    expect(records.size).toBe(1);
    expect(transport.get).toHaveBeenCalledWith(row.record.id);
    await store.remove(row);
    expect(await store.list()).toEqual([]);
    expect(records.size).toBe(2);
  });
  it("keeps unsupported payloads visible and refuses overwrites", async () => {
    const store = createConfigurationStore(transport);
    const row = await store.save("query", "q", "Query", {});
    records.set(row.record.id, { ...row.record, schemaVersion: 999 });
    const unsupported = (await store.list())[0];
    expect(unsupported.error).toContain("Unsupported");
    await expect(store.save("query", "q", "Query", {}, unsupported)).rejects.toThrow("cannot be overwritten");
  });
  it("fails closed on absent host scope, oversize payloads and unverified writes", async () => {
    const store = createConfigurationStore(transport);
    transport.scope.mockResolvedValueOnce({ tenantId: "", userId });
    await expect(store.list()).rejects.toThrow("Authenticated host");
    await expect(store.save("query", "q", "Query", "x".repeat(1_048_576))).rejects.toThrow("1 MB");
    transport.get.mockResolvedValueOnce(null);
    await expect(store.save("query", "q", "Query", {})).rejects.toThrow("verified");
  });
  it("scopes personal preferences independently and refuses another subject's revision", async () => {
    const store = createConfigurationStore(transport);
    const own = await store.save("favorite", "q", "Query", true);
    transport.scope.mockResolvedValue({ tenantId, userId: otherUser });
    expect(await store.find("favorite", "q")).toBeUndefined();
    await store.save("favorite", "q", "Query", false);
    await expect(store.save("favorite", "q", "Query", false, own)).rejects.toThrow("different scope");
    expect((await store.list()).map((c) => c.envelope?.value)).toEqual([true, false]);
  });
});
