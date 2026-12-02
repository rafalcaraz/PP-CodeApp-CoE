import { beforeEach, vi } from "vitest";
import type { ConfigurationRecord, ConfigurationKind } from "../shared/saved-configurations/store";

const mocks = vi.hoisted(() => ({
  records: new Map<string, ConfigurationRecord>(),
  createRecord: vi.fn(),
  listRecords: vi.fn(),
}));
export const records = mocks.records;
export const createRecord = mocks.createRecord;
export const listRecords = mocks.listRecords;
vi.mock("../shared/saved-configurations/dataverse", async () => {
  const { createConfigurationStore } = await import("../shared/saved-configurations/store");
  return { configurationStore: createConfigurationStore({
    scope: async () => ({ tenantId: "00000000-0000-0000-0000-000000000001", userId: "00000000-0000-0000-0000-000000000002" }),
    list: mocks.listRecords,
    get: async (id) => mocks.records.get(id) ?? null,
    create: mocks.createRecord,
  }) };
});
beforeEach(() => {
  records.clear();
  createRecord.mockReset().mockImplementation(async (record: ConfigurationRecord) => {
    if (records.has(record.id)) throw new Error("Duplicate primary key");
    records.set(record.id, structuredClone(record));
  });
  listRecords.mockReset().mockImplementation(async () => [...records.values()]);
});
export async function seedConfiguration(kind: ConfigurationKind, value: { id: string; name: string }): Promise<void> {
  const { configurationStore } = await import("../shared/saved-configurations");
  await configurationStore.save(kind, value.id, value.name, value);
}
