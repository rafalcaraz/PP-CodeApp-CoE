import { Msftcsa_savedconfigurationsService as Service } from "../../generated/services/Msftcsa_savedconfigurationsService";
import type { Msftcsa_savedconfigurations } from "../../generated/models/Msftcsa_savedconfigurationsModel";
import { createConfigurationStore, type ConfigurationRecord } from "./store";

function mapRecord(row: Msftcsa_savedconfigurations): ConfigurationRecord {
  return { id: row.msftcsa_savedconfigurationid, name: row.msftcsa_name, key: row.msftcsa_configurationkey,
    kind: row.msftcsa_kind, tenantId: row.msftcsa_targettenant, payload: row.msftcsa_payload, schemaVersion: row.msftcsa_schemaversion };
}
export const configurationStore = createConfigurationStore({
  async scope() {
    const { getContext } = await import("@microsoft/power-apps/app");
    const context = await getContext();
    return { tenantId: context.user.tenantId ?? "", userId: context.user.objectId ?? "" };
  },
  async list(tenantId) {
    const rows: ConfigurationRecord[] = [];
    const seen = new Set<string>();
    let skipToken: string | undefined;
    do {
      const result = await Service.getAll({ filter: `Microsoft.Dynamics.CRM.EqualUserId(PropertyName='ownerid') and msftcsa_targettenant eq '${tenantId}'`, maxPageSize: 500, skipToken });
      if (!result.success) throw result.error ?? new Error("Dataverse configuration read failed.");
      if (!Array.isArray(result.data)) throw new Error("Dataverse returned an unsupported configuration response.");
      rows.push(...result.data.map(mapRecord));
      skipToken = result.skipToken;
      if (skipToken && seen.has(skipToken)) throw new Error("Dataverse repeated a configuration continuation token.");
      if (skipToken) seen.add(skipToken);
    } while (skipToken);
    return rows;
  },
  async get(id) {
    const result = await Service.getAll({ filter: `Microsoft.Dynamics.CRM.EqualUserId(PropertyName='ownerid') and msftcsa_savedconfigurationid eq ${id}`, top: 1 });
    if (!result.success) throw result.error ?? new Error("Dataverse configuration verification failed.");
    return result.data?.[0] ? mapRecord(result.data[0]) : null;
  },
  async create(record) {
    // Keep the explicit primary key: duplicate-key rejection is the atomic
    // concurrency guard. The generated Omit type does not strip runtime fields.
    const input = {
      msftcsa_savedconfigurationid: record.id, msftcsa_name: record.name,
      msftcsa_kind: record.kind, msftcsa_configurationkey: record.key,
      msftcsa_targettenant: record.tenantId, msftcsa_payload: record.payload,
      msftcsa_schemaversion: record.schemaVersion, statecode: 0 as const,
    };
    const result = await Service.create(input);
    if (!result.success) throw result.error ?? new Error("Dataverse configuration save failed.");
  },
});
