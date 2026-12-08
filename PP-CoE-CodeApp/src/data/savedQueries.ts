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

import { isQueryConditionGroup, type QueryCondition, type QueryFilter, type QuerySpec } from "./inventory";
import { validateClausesValue } from "./clauseValidation";
import type { Clause } from "../generated/models/PowerPlatformforAdminsV2Model";
import { configurationStore, type Configuration } from "../shared/saved-configurations";
import { isTableView, type TableView } from "../shared/resource-table/model";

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

/** Reusable, unbound definition. Investigation identities and results are never saved. */
export type MakerResearchPresentation = Partial<Record<"All" | "Apps" | "Flows" | "Agents" | "Power Pages", Omit<TableView, "filters">>>;
export interface ResearchFollowupDefaults { message: string; signature: string }

export interface MakerResearchDefinition {
  id: string;
  version: 1;
  name: string;
  description: string;
  source: SavedQuerySource;
  spec?: QuerySpec;
  clauses: Clause[];
  pageSize: number;
  relationship: "createdBy" | "ownerId";
  agentsOnly: boolean;
  exercise: "resources" | "summary";
  presentation?: MakerResearchPresentation;
  followup?: ResearchFollowupDefaults;
  createdAt: string;
  updatedAt: string;
  revisionId?: string;
}

export type MakerResearchInput = Omit<MakerResearchDefinition, "id" | "version" | "createdAt" | "updatedAt" | "revisionId">;

const researchScopeError = "Remove createdBy, ownerId and environmentId predicates or expressions from the reusable base query before saving. Choose the maker, relationship and environment in Maker Research instead.";
const scopeReference = /(?:^|[^a-z0-9_])(?:createdBy|ownerId|environmentId)(?:$|[^a-z0-9_])/i;
const researchKeys = ["id", "version", "name", "description", "source", "spec", "clauses", "pageSize", "relationship", "agentsOnly", "exercise", "presentation", "followup", "createdAt", "updatedAt", "revisionId"];
const researchFamilies = new Set(["All", "Apps", "Flows", "Agents", "Power Pages"]);
const researchActions = new Set(["select", "inspect"]);

function cleanResearchPresentation(views: MakerResearchPresentation): MakerResearchPresentation {
  return Object.fromEntries(Object.entries(views).map(([family, view]) => [family, {
    version: 1,
    columns: view.columns.filter((id) => !researchActions.has(id)),
    widths: Object.fromEntries(Object.entries(view.widths).filter(([id]) => !researchActions.has(id))),
    ...(view.sort && !researchActions.has(view.sort.id) ? { sort: { id: view.sort.id, direction: view.sort.direction } } : {}),
    ...(view.customColumns ? { customColumns: view.customColumns.map((column) => ({
      id: column.id, path: column.path, label: column.label, kind: column.kind,
    })) } : {}),
  }]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanResearchFilter(filter: QueryFilter): QueryFilter {
  return { field: filter.field, op: filter.op, value: filter.value,
    ...(filter.connectorId !== undefined ? { connectorId: filter.connectorId } : {}) };
}

function cleanResearchCondition(node: QueryCondition): QueryCondition {
  return node.kind === "condition" ? { kind: "condition", filter: cleanResearchFilter(node.filter) } :
    { kind: "group", operator: node.operator, children: node.children.map(cleanResearchCondition) };
}

function cleanResearchSpec(spec: QuerySpec): QuerySpec {
  return { resourceTypes: [...spec.resourceTypes], filters: spec.filters.map(cleanResearchFilter),
    ...(spec.conditions ? { conditions: cleanResearchCondition(spec.conditions) as QuerySpec["conditions"] } : {}),
    orderField: spec.orderField, orderDirection: spec.orderDirection, limit: spec.limit };
}

/** Only connector-contract fields survive, including inside nested subqueries. */
function cleanResearchClauses(clauses: Clause[]): Clause[] {
  return clauses.map((clause) => {
    const c = clause as unknown as Record<string, unknown>;
    const fields: Record<string, string[]> = {
      where: ["FieldName", "Operator", "Values"], project: ["FieldList"], distinct: ["FieldList"],
      take: ["TakeCount"], orderby: ["FieldNamesAscDesc"], count: [],
      extend: ["FieldName", "Expression"], summarize: ["SummarizeClauseExpression"],
      join: ["JoinKind", "LeftColumnName", "RightColumnName", "RightTable"],
    };
    const result: Record<string, unknown> = { $type: c.$type };
    for (const key of fields[clause.$type]) {
      if (c[key] !== undefined) result[key] = Array.isArray(c[key]) ? [...c[key]] : c[key];
    }
    if (clause.$type === "summarize") {
      const e = c.SummarizeClauseExpression as Record<string, unknown>;
      result.SummarizeClauseExpression = {
        OperatorName: e.OperatorName,
        ...(e.OperatorFieldName !== undefined ? { OperatorFieldName: e.OperatorFieldName } : {}),
        ...(Array.isArray(e.FieldList) ? { FieldList: [...e.FieldList] } : {}),
      };
    }
    if (clause.$type === "orderby") result.FieldNamesAscDesc = { ...c.FieldNamesAscDesc as object };
    if (clause.$type === "join") {
      const right = c.RightTable as { TableName: string; Clauses: Clause[] };
      result.RightTable = { TableName: right.TableName, Clauses: cleanResearchClauses(right.Clauses) };
    }
    return result as unknown as Clause;
  });
}

function researchClausesError(value: unknown, depth = 0): string | undefined {
  if (depth > 10) return "Maker Research subqueries exceed the supported nesting depth.";
  const validation = validateClausesValue(value);
  if (!validation.ok) return validation.message;
  for (const clause of validation.clauses as Record<string, unknown>[]) {
    if (clause.$type === "where" || clause.$type === "extend") {
      const expressions = [clause.FieldName, clause.Operator, clause.Expression, ...(Array.isArray(clause.Values) ? clause.Values : [])];
      if (expressions.some((v) => typeof v === "string" && scopeReference.test(v))) return researchScopeError;
    }
    if (clause.$type === "join") {
      if (!isRecord(clause.RightTable) || typeof clause.RightTable.TableName !== "string" || !clause.RightTable.TableName.trim()) {
        return "Maker Research joins require a RightTable with TableName and Clauses.";
      }
      if ([clause.LeftColumnName, clause.RightColumnName, clause.RightTable.TableName].some((v) => typeof v === "string" && scopeReference.test(v))) return researchScopeError;
      const error = researchClausesError(clause.RightTable.Clauses, depth + 1);
      if (error) return error;
    }
  }
}

function researchInputError(value: unknown): string | undefined {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.description !== "string" ||
    (value.source !== "builder" && value.source !== "raw") ||
    !Number.isInteger(value.pageSize) || Number(value.pageSize) < 1 || Number(value.pageSize) > 500 ||
    (value.relationship !== "createdBy" && value.relationship !== "ownerId") ||
    typeof value.agentsOnly !== "boolean" || (value.exercise !== "resources" && value.exercise !== "summary")) {
    return "Invalid Maker Research definition. Supply a source, relationship, exercise and page size from 1 to 500.";
  }
  if (value.presentation !== undefined && (!isRecord(value.presentation) ||
    Object.entries(value.presentation).some(([family, view]) => !researchFamilies.has(family) ||
      !isRecord(view) || !isTableView({ ...view, filters: {} })))) {
    return "Invalid Maker Research column layout.";
  }
  if (value.followup !== undefined && (!isRecord(value.followup) ||
    typeof value.followup.message !== "string" || typeof value.followup.signature !== "string")) {
    return "Invalid Maker Research reusable follow-up text.";
  }
  if ((value.source === "builder" && !isQuerySpec(value.spec)) || (value.spec !== undefined && !isQuerySpec(value.spec))) {
    return "Invalid Maker Research builder specification.";
  }
  if (isQuerySpec(value.spec)) {
    const filters = (node: QueryCondition): QueryFilter[] => node.kind === "condition" ? [node.filter] : node.children.flatMap(filters);
    const allFilters = value.spec.conditions ? filters(value.spec.conditions) : value.spec.filters;
    if (allFilters.some((f) => scopeReference.test(f.field) || scopeReference.test(f.op))) return researchScopeError;
  }
  return researchClausesError(value.clauses);
}

function cleanResearchInput(input: MakerResearchInput): MakerResearchInput {
  const error = researchInputError(input);
  if (error) throw new Error(error);
  return {
    name: input.name.trim() || "Untitled Maker Research query", description: input.description.trim(),
    source: input.source, ...(input.source === "builder" ? { spec: cleanResearchSpec(input.spec!) } : {}),
    clauses: cleanResearchClauses(input.clauses), pageSize: input.pageSize,
    relationship: input.relationship, agentsOnly: input.agentsOnly, exercise: input.exercise,
    ...(input.presentation ? { presentation: cleanResearchPresentation(input.presentation) } : {}),
    ...(input.followup ? { followup: { message: input.followup.message, signature: input.followup.signature } } : {}),
  };
}

function hasOnlyCleanProperties(value: unknown, clean: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  if (!clean || typeof clean !== "object") return false;
  return Object.keys(value).every((key) => Object.hasOwn(clean, key) &&
    hasOnlyCleanProperties((value as Record<string, unknown>)[key], (clean as Record<string, unknown>)[key]));
}

export function isMakerResearchDefinition(value: unknown): value is MakerResearchDefinition {
  if (!isRecord(value) || Object.keys(value).some((key) => !researchKeys.includes(key)) ||
    value.version !== 1 || typeof value.id !== "string" || !value.id || value.id.length > 200 ||
    typeof value.createdAt !== "string" || typeof value.updatedAt !== "string" ||
    (value.revisionId !== undefined && typeof value.revisionId !== "string") || researchInputError(value)) return false;
  const input = value as unknown as MakerResearchInput;
  return (input.source !== "raw" || input.spec === undefined) &&
    (input.presentation === undefined || hasOnlyCleanProperties(input.presentation, cleanResearchPresentation(input.presentation))) &&
    (input.followup === undefined || hasOnlyCleanProperties(input.followup, { message: input.followup.message, signature: input.followup.signature })) &&
    hasOnlyCleanProperties(input.clauses, cleanResearchClauses(input.clauses)) &&
    (input.spec === undefined || hasOnlyCleanProperties(input.spec, cleanResearchSpec(input.spec)));
}

export async function listMakerResearchQueries(): Promise<MakerResearchDefinition[]> {
  const scope = await configurationStore.scope();
  return (await configurationStore.list()).filter((r) => r.record.kind === "maker-research-query").map((record) => {
    const value = record.envelope?.value;
    if (record.error || record.envelope?.subject !== scope.userId || !isMakerResearchDefinition(value) || value.id !== record.record.key) {
      throw new Error("Maker Research templates contain an invalid or unsupported record. Existing data has not been changed. Review Configuration.");
    }
    return { ...value, revisionId: record.record.id };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createMakerResearchQuery(input: MakerResearchInput): Promise<MakerResearchDefinition> {
  const content = cleanResearchInput(input);
  const timestamp = nowIso();
  const value: MakerResearchDefinition = { ...content, id: genId("mrq"), version: 1, createdAt: timestamp, updatedAt: timestamp };
  const saved = await configurationStore.save("maker-research-query", value.id, value.name, value);
  return { ...value, revisionId: saved.record.id };
}

export async function updateMakerResearchQuery(
  id: string, input: MakerResearchInput, expectedRevisionId: string,
): Promise<MakerResearchDefinition | null> {
  const content = cleanResearchInput(input);
  const previous = await configurationStore.find("maker-research-query", id);
  if (!previous || previous.envelope?.deleted) return null;
  if (!expectedRevisionId || previous.record.id !== expectedRevisionId) {
    throw new Error("This Maker Research template changed after it was loaded. Keep your draft and reload before retrying.");
  }
  if (previous.error || !isMakerResearchDefinition(previous.envelope?.value) || previous.envelope.value.id !== id) {
    throw new Error("Unsupported Maker Research template cannot be overwritten.");
  }
  const value: MakerResearchDefinition = { ...content, id, version: 1, createdAt: previous.envelope.value.createdAt, updatedAt: nowIso() };
  const saved = await configurationStore.save("maker-research-query", id, value.name, value, previous);
  return { ...value, revisionId: saved.record.id };
}

export async function deleteMakerResearchQuery(id: string, expectedRevisionId: string): Promise<void> {
  const previous = await configurationStore.find("maker-research-query", id);
  if (!previous || previous.envelope?.deleted) return;
  if (!expectedRevisionId || previous.record.id !== expectedRevisionId) {
    throw new Error("This Maker Research template changed after it was loaded. Reload before deleting.");
  }
  await configurationStore.remove(previous);
}
