import { buildQueryExecutionPlan, hasPairedOperationFilters, queryFilters, ResourceType, resourceTypeShort, validateQuerySpec, type QuerySpec, type ResourceTypeValue } from "../../../data/inventory";
import { validateClausesValue } from "../../../data/clauseValidation";
import type { Clause } from "../../../generated/models/PowerPlatformforAdminsV2Model";
import { getPath } from "../workspace";
import { readRowProperty, retainSourceRecord } from "../../../shared/record-properties";

export const SITE_TYPE = "microsoft.powerpages/sites";
export const RESOURCE_FAMILIES = ["Agents", "Apps", "Flows", "Power Pages"] as const;
export type ResourceFamily = typeof RESOURCE_FAMILIES[number];
export const FAMILY_TYPES: Record<ResourceFamily, ResourceTypeValue[]> = {
  Agents: [ResourceType.CopilotStudioAgent],
  Apps: [ResourceType.CanvasApp, ResourceType.ModelDrivenApp, ResourceType.CodeApp, ResourceType.AppBuilderApp],
  Flows: [ResourceType.CloudFlow, ResourceType.AgentFlow, ResourceType.WorkflowAgentFlow],
  "Power Pages": [ResourceType.PowerPagesSite],
};
export const RESEARCH_TYPES: ResourceTypeValue[] = [
  ResourceType.CanvasApp, ResourceType.ModelDrivenApp, ResourceType.CodeApp, ResourceType.AppBuilderApp,
  ResourceType.CloudFlow, ResourceType.AgentFlow, ResourceType.WorkflowAgentFlow, ResourceType.CopilotStudioAgent,
  ResourceType.PowerPagesSite,
];
export const defaultResearchSpec = (): QuerySpec => ({
  resourceTypes: [...RESEARCH_TYPES], filters: [], orderField: "properties.displayName", orderDirection: "asc", limit: 500,
});
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ENVIRONMENT_ID = /^(?:default-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const normalizeGuid = (text: string) => text.trim().replace(/^\{|\}$/g, "").toLowerCase();
export const normalizeEnvironmentIds = (ids: string[]) => [...new Set(ids.map(normalizeGuid))].sort();
export type Relationship = "createdBy" | "ownerId";
export type Exercise = "resources" | "summary";
export interface ResearchScope {
  investigationMode?: "maker" | "query";
  makerId: string;
  missingMaker?: boolean;
  environmentIds: string[];
  allEnvironments: boolean;
  relationship: Relationship;
  agentsOnly: boolean;
  exercise: Exercise;
}
const clause = <T extends Clause>(value: T): Clause => value;
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;
export const scopedField = /\b(?:createdBy|ownerId|environmentId)\b/i;

export function reusableClauseErrors(clauses: Clause[]): string[] {
  const errors: string[] = [];
  for (const c of clauses) {
    if (c.$type === "where" && "FieldName" in c && typeof c.FieldName === "string" && scopedField.test(c.FieldName)) {
      errors.push("Keep maker and environment filters in the investigation controls, not in the reusable query.");
    }
    if (c.$type === "join" && "RightTable" in c && c.RightTable && typeof c.RightTable === "object" &&
      "Clauses" in c.RightTable && Array.isArray(c.RightTable.Clauses)) {
      errors.push(...reusableClauseErrors(c.RightTable.Clauses));
    }
  }
  return errors;
}

export function compileResearch(scope: ResearchScope, spec: QuerySpec, raw?: Clause[], now = new Date()): Clause[] {
  const queryFirst = scope.investigationMode === "query";
  if (queryFirst && scope.exercise !== "resources") throw new Error("Query-first discovery requires a resource query, not a maker summary.");
  const environmentIds = normalizeEnvironmentIds(scope.environmentIds);
  if (!scope.allEnvironments && (!environmentIds.length || environmentIds.some((id) => !ENVIRONMENT_ID.test(id)))) throw new Error("Select environments or add valid environment IDs (GUID or Default-GUID), or explicitly choose All environments.");
  if (!queryFirst && scope.exercise === "resources" && !scope.missingMaker && !GUID.test(normalizeGuid(scope.makerId))) throw new Error("Select a maker or resolve a valid maker GUID.");
  if (!Number.isInteger(spec.limit) || spec.limit < 1 || spec.limit > 500) throw new Error("API batch size must be an integer from 1 to 500.");
  if (hasPairedOperationFilters(spec) && raw === undefined) throw new Error("Paired connector-operation evidence is not a server-only query. Use the existing Queries scan for this filter.");
  if (raw === undefined) {
    const errors = [...validateQuerySpec(spec), ...queryFilters(spec).filter((f) => scopedField.test(f.field)).map(() => "Use the maker/environment controls instead of bound filters.")];
    if (errors.length) throw new Error(errors.join(" "));
  }
  const base = raw ?? buildQueryExecutionPlan(spec.resourceTypes.length ? spec : { ...spec, resourceTypes: [...RESEARCH_TYPES] }, now).clauses;
  const validation = validateClausesValue(base);
  if (!validation.ok) throw new Error(validation.message);
  const bindingErrors = reusableClauseErrors(base);
  if (bindingErrors.length) throw new Error(bindingErrors[0]);
  const types = scope.agentsOnly ? [ResourceType.CopilotStudioAgent] : RESEARCH_TYPES;
  const clauses: Clause[] = [clause({ $type: "where", FieldName: "type", Operator: "in~", Values: types.map(literal) })];
  clauses.push(clause({
    $type: "where", FieldName: "(type !~ 'microsoft.copilotstudio/agents' or tostring(properties.schemaName) !startswith 'msdyn_')", Operator: "==", Values: ["true"],
  }));
  if (!scope.allEnvironments) clauses.push(clause({
    $type: "where", FieldName: "tostring(properties.environmentId)", Operator: "in~", Values: environmentIds.map(literal),
  }));
  if (!queryFirst && scope.exercise === "resources") clauses.push(clause(scope.missingMaker ? {
    $type: "where", FieldName: `isempty(tostring(properties.${scope.relationship}))`, Operator: "==", Values: ["true"],
  } : {
    $type: "where", FieldName: `tostring(properties.${scope.relationship})`, Operator: "=~", Values: [literal(normalizeGuid(scope.makerId))],
  }));
  clauses.push(...base);
  if (scope.exercise === "summary" && raw === undefined) clauses.push(
    clause({ $type: "extend", FieldName: "makerId", Expression: `tostring(properties.${scope.relationship})` }),
    clause({ $type: "extend", FieldName: "resourceFamily", Expression: `case(type in~ ('microsoft.powerapps/canvasapps','microsoft.powerapps/modeldrivenapps','microsoft.powerapps/codeapps','microsoft.powerapps/apps'), 'Apps', type in~ ('microsoft.powerautomate/cloudflows','microsoft.powerautomate/agentflows','microsoft.powerautomate/m365agentflows'), 'Flows', type =~ 'microsoft.copilotstudio/agents', 'Agents', 'Power Pages')` }),
    clause({ $type: "summarize", SummarizeClauseExpression: { OperatorName: "count", OperatorFieldName: "resourceCount", FieldList: ["makerId", "resourceFamily"] } }),
    clause({ $type: "orderby", FieldNamesAscDesc: { resourceCount: "desc", makerId: "asc", resourceFamily: "asc" } }),
  );
  return clauses;
}

export function canonicalResources(clauses: Clause[]): Clause[] {
  return [...clauses, clause({ $type: "project", FieldList: [
    "resourceId = name", "resourceType = type", "resourceName = tostring(properties.displayName)",
    "environmentId = tostring(properties.environmentId)", "createdBy = tostring(properties.createdBy)",
    "ownerId = tostring(properties.ownerId)", "createdAt = tostring(properties.createdAt)",
    "modifiedAt = tostring(properties.lastModifiedAt)",
    "harness = tostring(properties.harness)", "subType = tostring(properties.subType)",
    "state = coalesce(tostring(properties.status), tostring(properties.state), tostring(properties.flowState))",
    "siteVisibility = tostring(properties.siteVisibility)",
    "properties",
  ] })];
}

export function familyQuery(clauses: Clause[], family: ResourceFamily): Clause[] {
  return [clause({ $type: "where", FieldName: "type", Operator: "in~", Values: FAMILY_TYPES[family].map(literal) }), ...clauses];
}

export interface ResearchResource {
  key: string;
  id: string;
  name: string;
  type: string;
  typeLabel: string;
  environmentId: string;
  environment: string;
  createdBy: string;
  ownerId: string;
  createdAt: string;
  modifiedAt: string;
  harness: string;
  subType: string;
  state: string;
  siteVisibility: string;
}
export function resourceFamily(resource: ResearchResource): ResourceFamily {
  const family = RESOURCE_FAMILIES.find((value) => FAMILY_TYPES[value].some((type) => type === resource.type));
  if (!family) throw new Error("Unsupported resource family. Follow-up is unavailable.");
  return family;
}
const text = (value: unknown) => typeof value === "string" ? value : "";
const resourceField = (row: unknown, alias: string, path: string) => text(getPath(row, alias) ?? getPath(row, path));
const propertiesFingerprint = (resource: ResearchResource) => JSON.stringify(readRowProperty(resource, "properties"),
  (_key: string, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value);
export function researchResources(rows: unknown[], environments: Map<string, string>): ResearchResource[] {
  const resources = new Map<string, ResearchResource>();
  for (const row of rows) {
    const id = resourceField(row, "resourceId", "name"), type = resourceField(row, "resourceType", "type").toLowerCase();
    const environmentId = resourceField(row, "environmentId", "properties.environmentId");
    if (!id || !RESEARCH_TYPES.some((t) => t === type) || !environmentId) throw new Error("A resource row is missing its supported type, ID, or environment. Follow-up is unavailable.");
    const key = JSON.stringify([environmentId.toLowerCase(), type.toLowerCase(), id.toLowerCase()]);
    const resource = retainSourceRecord<ResearchResource>({
      key, id, type, environmentId, name: resourceField(row, "resourceName", "properties.displayName") || "Unnamed resource",
      typeLabel: type === SITE_TYPE ? "Power Pages site" : resourceTypeShort(type as ResourceTypeValue),
      environment: environments.get(environmentId) || environments.get(environmentId.toLowerCase()) || `Environment ${environmentId}`,
      createdBy: resourceField(row, "createdBy", "properties.createdBy"), ownerId: resourceField(row, "ownerId", "properties.ownerId"),
      createdAt: resourceField(row, "createdAt", "properties.createdAt"), modifiedAt: resourceField(row, "modifiedAt", "properties.lastModifiedAt"),
      harness: resourceField(row, "harness", "properties.harness"), subType: resourceField(row, "subType", "properties.subType"),
      state: resourceField(row, "state", "properties.status") || resourceField(row, "legacyState", "properties.state") || resourceField(row, "flowState", "properties.flowState"),
      siteVisibility: resourceField(row, "siteVisibility", "properties.siteVisibility"),
    }, row);
    const existing = resources.get(key);
    if (existing && (JSON.stringify(existing) !== JSON.stringify(resource) ||
      propertiesFingerprint(existing) !== propertiesFingerprint(resource))) {
      throw new Error("Conflicting records were returned for one resource. Refresh before preparing follow-up.");
    }
    resources.set(key, resource);
  }
  return [...resources.values()];
}
export interface MakerSummary { makerId: string; Apps: number; Flows: number; Agents: number; "Power Pages": number; Total: number }
export function makerSummaries(rows: unknown[]): MakerSummary[] {
  const summaries = new Map<string, MakerSummary>();
  const groups = new Set<string>();
  for (const row of rows) {
    const makerId = getPath(row, "makerId"), family = getPath(row, "resourceFamily"), count = getPath(row, "resourceCount");
    if (typeof makerId !== "string" || !["Apps", "Flows", "Agents", "Power Pages"].includes(String(family)) ||
      typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("The maker summary has an invalid shape. Counts are unavailable.");
    const key = makerId.toLowerCase();
    const group = JSON.stringify([key, family]);
    if (groups.has(group)) throw new Error("The maker summary contains repeated groups. Refresh before relying on counts.");
    groups.add(group);
    const summary = summaries.get(key) ?? { makerId, Apps: 0, Flows: 0, Agents: 0, "Power Pages": 0, Total: 0 };
    summary[family as "Apps" | "Flows" | "Agents" | "Power Pages"] += count;
    summary.Total += count;
    summaries.set(key, summary);
  }
  return [...summaries.values()].sort((a, b) => b.Total - a.Total || a.makerId.localeCompare(b.makerId));
}
