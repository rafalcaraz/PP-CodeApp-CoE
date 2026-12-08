import { configurationStore, type ConfigurationKind } from "../../shared/saved-configurations";
import { isMakerResearchDefinition, isSavedQuery } from "../../data/savedQueries";
import { isDashboard } from "../../data/dashboards";
import { isTableView } from "../../shared/resource-table/model";

export { configurationStore };
export interface BrowserConfiguration {
  kind: ConfigurationKind;
  key: string;
  name: string;
  value: unknown;
  error?: string;
}
export function validConfiguration(kind: string, value: unknown): boolean {
  if (kind === "maker-research-query") return isMakerResearchDefinition(value);
  return kind === "query" ? isSavedQuery(value) && (value.source !== "builder" || !!value.spec) :
    kind === "dashboard" ? isDashboard(value) : kind === "table-view" ? isTableView(value) :
      kind === "favorite" ? typeof value === "boolean" : false;
}
export function browserConfigurations(): BrowserConfiguration[] {
  const rows: BrowserConfiguration[] = [];
  for (const [storageKey, kind] of [["ppcoe.savedQueries.v1", "query"], ["ppcoe.dashboards.v2", "dashboard"]] as const) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) continue;
      const values: unknown = JSON.parse(raw);
      if (!Array.isArray(values)) throw new Error("Expected an array");
      values.forEach((value, index) => {
        const valid = validConfiguration(kind, value);
        const record = value as { id?: string; name?: string };
        rows.push({ kind, key: valid ? record.id! : `${storageKey}:${index}`, name: typeof record?.name === "string" ? record.name : `${storageKey} record ${index + 1}`,
          value, error: valid ? undefined : "Invalid or unsupported browser record; not imported." });
      });
    } catch (cause) {
      rows.push({ kind, key: storageKey, name: storageKey, value: null, error: String(cause) });
    }
  }
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key || !(/^ppcoe\.table\.[\w-]+\.v1$/.test(key) || /^ppcoe\.deep-inventory\.results\.v1:[\w-]+$/.test(key))) continue;
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key)!);
      rows.push({ kind: "table-view", key, name: key, value, error: isTableView(value) ? undefined : "Unsupported table preferences; not imported." });
    } catch (cause) { rows.push({ kind: "table-view", key, name: key, value: null, error: String(cause) }); }
  }
  return rows;
}
export async function importBrowserConfiguration(candidate: BrowserConfiguration): Promise<void> {
  if (candidate.error || !validConfiguration(candidate.kind, candidate.value)) throw new Error("Invalid browser configuration; original data is unchanged.");
  const value = candidate.kind === "query" ? { ...candidate.value as object } as Record<string, unknown> : candidate.value;
  if (candidate.kind === "query") delete (value as Record<string, unknown>).favorite;
  const previous = await configurationStore.find(candidate.kind, candidate.key);
  if (previous) {
    if (previous.error || previous.envelope?.deleted || JSON.stringify(previous.envelope?.value) !== JSON.stringify(value)) {
      throw new Error("A different configuration with this identity already exists. Import will not overwrite it.");
    }
  } else {
    await configurationStore.save(candidate.kind, candidate.key, candidate.name, value);
  }
  if (candidate.kind === "query" && (candidate.value as { favorite?: boolean }).favorite === true) {
    const favorite = await configurationStore.find("favorite", candidate.key);
    if (!favorite) await configurationStore.save("favorite", candidate.key, candidate.name, true);
  }
}
export function configurationHref(kind: string, key: string): string | undefined {
  if (kind === "maker-research-query") return `/maker-research?load=${encodeURIComponent(key)}`;
  if (kind === "query" || kind === "favorite") return `/queries?load=${encodeURIComponent(key)}`;
  if (kind === "dashboard") return `/dashboards/${encodeURIComponent(key)}`;
  if (kind === "table-view") {
    if (key.startsWith("ppcoe.deep-inventory.results.v1:")) return "/deep-inventory";
    const match = /^ppcoe\.table\.([\w-]+)\.v1$/.exec(key);
    if (match && ["apps", "flows", "agents", "connectors", "environments", "environment-groups"].includes(match[1])) return `/${match[1]}`;
  }
  return undefined;
}
