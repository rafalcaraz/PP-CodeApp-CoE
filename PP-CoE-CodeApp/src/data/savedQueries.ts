/**
 * Saved queries.
 *
 * A saved query persists everything needed to re-run a query the user
 * composed in the Queries view: either a visual `QuerySpec` (when the
 * builder was the source) or a raw `Clause[]` payload (when the user
 * pasted JSON). The connector contract — `Clause[]` — is always stored
 * so the query keeps running even if the visual builder shape evolves.
 *
 * Writes are acknowledged and verified in the personal Dataverse
 * configuration store. Browser records are imported only on explicit request.
 */

import { isQueryConditionGroup, type QuerySpec } from "./inventory";
import type { Clause } from "../generated/models/PowerPlatformforAdminsV2Model";
import { configurationStore, type Configuration } from "../shared/saved-configurations";

export type SavedQuerySource = "builder" | "raw";

export interface SavedQuery {
  id: string;
  name: string;
  description: string;
  /** Where the clauses came from. "builder" means the visual builder produced
   *  them and `spec` is also present so loading round-trips the UI. "raw"
   *  means the user pasted them; only `clauses` is meaningful. */
  source: SavedQuerySource;
  /** Present iff `source === "builder"`. Lets the visual builder repopulate. */
  spec?: QuerySpec;
  /** Always present. This is what `runRawQuery` consumes. */
  clauses: Clause[];
  /** Default page size (`Top`) to use when running. */
  pageSize?: number;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
  /** Read-time concurrency token; never part of the persisted query payload. */
  revisionId?: string;
}

const snapshots = new Map<string, Configuration>();

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function isSavedQuery(value: unknown): value is SavedQuery {
  if (!value || typeof value !== "object") return false;
  const q = value as Record<string, unknown>;
  return typeof q.id === "string" && !!q.id && q.id.length <= 200 && typeof q.name === "string" &&
    typeof q.description === "string" && (q.source === "raw" || q.source === "builder") &&
    Array.isArray(q.clauses) && q.clauses.every((c) =>
      c && typeof c === "object" && typeof c.$type === "string") &&
    typeof q.createdAt === "string" && typeof q.updatedAt === "string" &&
    (q.favorite === undefined || typeof q.favorite === "boolean") &&
    (q.pageSize === undefined || (Number.isInteger(q.pageSize) && Number(q.pageSize) >= 1 && Number(q.pageSize) <= 500)) &&
    (q.source !== "builder" || isQuerySpec(q.spec)) &&
    (q.spec === undefined || isQuerySpec(q.spec));
}

export function isQuerySpec(value: unknown): value is QuerySpec {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return Array.isArray(s.resourceTypes) && s.resourceTypes.every((t) => typeof t === "string") &&
    Array.isArray(s.filters) && s.filters.every((f) =>
      f && typeof f === "object" && typeof f.field === "string" &&
      typeof f.op === "string" && typeof f.value === "string" &&
      (f.connectorId === undefined || typeof f.connectorId === "string")) &&
    (s.conditions === undefined ||
      (s.filters.length === 0 && isQueryConditionGroup(s.conditions))) &&
    typeof s.orderField === "string" && (s.orderDirection === "asc" || s.orderDirection === "desc") &&
    typeof s.limit === "number" && Number.isFinite(s.limit) && s.limit >= 1 && s.limit <= 500;
}

let storageError = "";
export function getSavedQueriesStorageError(): string {
  return storageError;
}

async function readStore(): Promise<SavedQuery[]> {
  storageError = "";
  try {
    const scope = await configurationStore.scope();
    const records = await configurationStore.list();
    return records.filter((r) => r.record.kind === "query").map((record) => {
      if (record.error || !isSavedQuery(record.envelope?.value) || record.envelope.value.id !== record.record.key) throw new Error("Saved queries contain an invalid or unsupported record. Existing data has not been changed. Review Configuration.");
      const query = record.envelope!.value as SavedQuery;
      snapshots.set(query.id, record);
      const favorite = records.find((r) => r.record.kind === "favorite" && r.record.key === query.id && r.envelope?.subject === scope.userId);
      return { ...query, revisionId: record.record.id, favorite: favorite?.envelope?.value === true };
    });
  } catch (error) {
    storageError = error instanceof Error ? error.message : "Could not read saved queries.";
    throw new Error(storageError);
  }
}

async function writeQuery(query: SavedQuery, previous?: Configuration): Promise<SavedQuery> {
  const value = { ...query };
  delete value.favorite;
  delete value.revisionId;
  if (!isSavedQuery(value)) throw new Error("Invalid saved query.");
  const saved = await configurationStore.save("query", query.id, query.name, value, previous);
  snapshots.set(query.id, saved);
  return { ...query, revisionId: saved.record.id };
}

/** Read all saved queries, newest first. */
export async function listSavedQueries(): Promise<SavedQuery[]> {
  return (await readStore())
    .slice()
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

export async function getSavedQuery(id: string): Promise<SavedQuery | null> {
  return (await readStore()).find((q) => q.id === id) ?? null;
}

export interface SavedQueryInput {
  name: string;
  description: string;
  source: SavedQuerySource;
  spec?: QuerySpec;
  clauses: Clause[];
  pageSize?: number;
  favorite?: boolean;
}

/** Create a new saved query. Returns the persisted row. */
export async function createSavedQuery(input: SavedQueryInput): Promise<SavedQuery> {
  const q: SavedQuery = {
    id: genId("q"),
    name: input.name.trim() || "Untitled query",
    description: input.description.trim(),
    source: input.source,
    spec: input.source === "builder" ? input.spec : undefined,
    clauses: input.clauses,
    pageSize: input.pageSize,
    favorite: input.favorite ?? false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  const saved = await writeQuery(q);
  if (input.favorite) await configurationStore.save("favorite", q.id, q.name, true);
  return saved;
}

/** Patch fields on an existing saved query. Returns the new row, or null
 *  if not found. */
export async function updateSavedQuery(
  id: string,
  patch: Partial<SavedQueryInput>,
  expectedRevisionId?: string,
): Promise<SavedQuery | null> {
  const previous = snapshots.get(id) ?? await configurationStore.find("query", id);
  if (!previous) return null;
  if (expectedRevisionId !== undefined && previous.record.id !== expectedRevisionId) {
    throw new Error("This saved query changed after it was loaded. Keep your draft and reload before retrying.");
  }
  if (previous.error || !isSavedQuery(previous.envelope?.value)) throw new Error("Unsupported saved query cannot be overwritten.");
  const current = previous.envelope!.value as SavedQuery;
  if (Object.keys(patch).every((key) => key === "favorite")) {
    const favorite = await configurationStore.find("favorite", id);
    await configurationStore.save("favorite", id, current.name, patch.favorite === true, favorite);
    return { ...current, favorite: patch.favorite };
  }
  const next: SavedQuery = {
    ...current,
    ...patch,
    ...(patch.name !== undefined ? { name: patch.name.trim() || current.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
    updatedAt: nowIso(),
  };
  if (next.source === "raw") delete next.spec;
  return writeQuery(next, previous);
}

export async function deleteSavedQuery(id: string, expectedRevisionId?: string): Promise<void> {
  const previous = snapshots.get(id) ?? await configurationStore.find("query", id);
  if (previous && expectedRevisionId !== undefined && previous.record.id !== expectedRevisionId) {
    throw new Error("This saved query changed after it was loaded. Reload before deleting.");
  }
  if (previous) await configurationStore.remove(previous);
  snapshots.delete(id);
}
