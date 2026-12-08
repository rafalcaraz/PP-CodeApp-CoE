export const RESOURCE_TYPES = [
  "microsoft.powerapps/canvasapps",
  "microsoft.powerapps/modeldrivenapps",
  "microsoft.powerapps/codeapps",
  "microsoft.powerapps/apps",
  "microsoft.powerautomate/cloudflows",
  "microsoft.powerautomate/agentflows",
  "microsoft.powerautomate/m365agentflows",
  "microsoft.copilotstudio/agents",
  "microsoft.powerpages/sites",
] as const;

export type AttestationResourceType = typeof RESOURCE_TYPES[number];
export type AttestationChoice = "keep" | "retire" | "not-mine";
export type EnvironmentScope =
  | { kind: "all" }
  | { kind: "selected"; environmentIds: string[] };

export interface AttestationResource {
  id: string;
  type: AttestationResourceType;
  name: string;
  environmentId: string;
  environmentName: string;
  ownerId: string;
}

export interface CampaignSeed {
  schemaVersion: 1;
  requestId: string;
  tenantId: string;
  title: string;
  instructions: string;
  capturedAt: string;
  scope: EnvironmentScope;
  selection: "all-matching" | "selected";
  inventoryComplete: true;
  resources: AttestationResource[];
  query?: QueryProvenance;
}

export interface QueryProvenance {
  schemaVersion: 1;
  provider: "power-platform-query-resources";
  authoredDefinitionJson: string;
  boundClausesJson: string;
  initialOptions: { Top: number; Skip: 0; SkipToken: "" };
  kql: string;
}

export interface CampaignQueryRequest {
  schemaVersion: 1;
  populationMode: "query-request";
  requestId: string;
  tenantId: string;
  title: string;
  instructions: string;
  scope: EnvironmentScope;
  query: QueryProvenance;
}

export interface AttestationSubmission {
  schemaVersion: 1;
  requestId: string;
  itemId: string;
  cycle: number;
  choice: AttestationChoice;
  comment: string;
}

export interface CampaignRecipient {
  ownerId: string;
  resources: AttestationResource[];
}

export type AttestationPhase = "preparing" | "active" | "closed" | "failed";

export interface AttestationIdentity {
  userId: string;
  objectId: string;
  displayName: string;
  canAdminister: boolean;
}

export interface AttestationItemView {
  itemId: string;
  campaignId: string;
  campaignTitle: string;
  instructions: string;
  resourceId: string;
  resourceName: string;
  resourceType: AttestationResourceType;
  environmentId: string;
  environmentName: string;
  cycle: number;
  isCurrent: boolean;
  choice: AttestationChoice | null;
  comment: string;
  submittedAt: string | null;
  campaignPhase: AttestationPhase;
  ownerId?: string;
  submittedBy?: string | null;
}

export interface AttestationCampaignView {
  campaignId: string;
  title: string;
  phase: AttestationPhase;
  expectedItems: number | null;
  capturedAt: string | null;
  populationMode: "app-snapshot" | "query-request";
  scopeJson: string;
  queryText: string;
  createdAt: string;
}

export type AttestationCommand =
  | { operation: "identity" }
  | { operation: "begin"; populationMode: "app-snapshot"; campaign: Omit<CampaignSeed, "resources">; expectedItems: number }
  | { operation: "begin"; populationMode: "query-request"; campaign: CampaignQueryRequest }
  | { operation: "stage"; campaignId: string; resources: AttestationResource[] }
  | { operation: "activate" | "close"; campaignId: string }
  | { operation: "campaigns"; page?: string | null }
  | { operation: "mine"; campaignId?: string; page?: string | null }
  | { operation: "track"; campaignId: string; page?: string | null }
  | { operation: "submit"; submission: AttestationSubmission }
  | { operation: "reopen"; itemId: string };

export class AttestationContractError extends Error {
  constructor(path: string, reason: string) {
    super(`Invalid ${path}: ${reason}.`);
    this.name = "AttestationContractError";
  }
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ENVIRONMENT_ID = /^(?:default-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fail(path: string, reason: string): never {
  throw new AttestationContractError(path, reason);
}

function record(value: unknown, path: string, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fail(path, "expected an object");
  }
  if (Object.keys(value).some((key) => !fields.includes(key))) {
    return fail(path, "contains unsupported fields");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, path: string, allowEmpty = false, maxLength = Infinity): string {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
    return fail(path, allowEmpty ? "expected text" : "expected nonempty text");
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) return fail(path, "text exceeds its storage limit");
  return normalized;
}

function guid(value: unknown, path: string): string {
  const normalized = text(value, path).replace(/^\{(.+)\}$/, "$1").toLowerCase();
  if (!GUID.test(normalized)) return fail(path, "expected an Entra or record GUID");
  return normalized;
}

function environmentId(value: unknown, path: string): string {
  const normalized = text(value, path).replace(/^\{(.+)\}$/, "$1").toLowerCase();
  if (!ENVIRONMENT_ID.test(normalized)) return fail(path, "expected an environment identifier");
  return normalized;
}

function archivedJson(value: unknown, path: string, array: boolean): string {
  if (typeof value !== "string" || !value.trim() || value.length > 1048576) {
    return fail(path, "expected serialized JSON within the query archive limit");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return fail(path, "expected valid JSON");
  }
  if (array) {
    if (!Array.isArray(parsed) || !parsed.length || parsed.some((clause: unknown) =>
      !clause || typeof clause !== "object" || Array.isArray(clause) ||
      !("$type" in clause) || typeof clause.$type !== "string" || !clause.$type.trim())) {
      return fail(path, "expected a nonempty array of clause objects with a type");
    }
  } else if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail(path, "expected an authored definition object");
  }
  return value;
}

/** Archives a query; the existing query engine must validate it again before any execution. */
export function parseQueryProvenance(value: unknown): QueryProvenance {
  const path = "campaign.query";
  const input = record(value, path, [
    "schemaVersion", "provider", "authoredDefinitionJson", "boundClausesJson", "initialOptions", "kql",
  ]);
  if (input.schemaVersion !== 1) return fail(`${path}.schemaVersion`, "unsupported version");
  if (input.provider !== "power-platform-query-resources") {
    return fail(`${path}.provider`, "unsupported inventory provider");
  }
  const options = record(input.initialOptions, `${path}.initialOptions`, ["Top", "Skip", "SkipToken"]);
  if (typeof options.Top !== "number" || !Number.isInteger(options.Top) || options.Top < 1 || options.Top > 500) {
    return fail(`${path}.initialOptions.Top`, "expected a page size from 1 to 500");
  }
  if (options.Skip !== 0 || options.SkipToken !== "") {
    return fail(`${path}.initialOptions`, "archive the initial request, not a continuation page");
  }
  if (typeof input.kql !== "string" || !input.kql.trim() || input.kql.length > 100000) {
    return fail(`${path}.kql`, "expected readable query text within the query text limit");
  }
  const query: QueryProvenance = {
    schemaVersion: 1,
    provider: "power-platform-query-resources",
    authoredDefinitionJson: archivedJson(input.authoredDefinitionJson, `${path}.authoredDefinitionJson`, false),
    boundClausesJson: archivedJson(input.boundClausesJson, `${path}.boundClausesJson`, true),
    initialOptions: { Top: options.Top, Skip: 0, SkipToken: "" },
    kql: input.kql,
  };
  if (JSON.stringify(query).length > 1048576) return fail(path, "serialized query archive exceeds its storage limit");
  return query;
}

function scope(value: unknown): EnvironmentScope {
  const input = record(value, "campaign.scope", ["kind", "environmentIds"]);
  if (input.kind === "all") {
    if (Object.hasOwn(input, "environmentIds")) {
      return fail("campaign.scope", "all-environment scope cannot contain selected environments");
    }
    return { kind: "all" };
  }
  if (input.kind !== "selected" || !Array.isArray(input.environmentIds) || !input.environmentIds.length) {
    return fail("campaign.scope", "choose all environments explicitly or a nonempty selected set");
  }
  const ids = input.environmentIds.map((id: unknown, index: number) =>
    environmentId(id, `campaign.scope.environmentIds[${index}]`));
  const selected: EnvironmentScope = { kind: "selected", environmentIds: [...new Set(ids)].sort() };
  if (JSON.stringify(selected).length > 20000) return fail("campaign.scope", "serialized scope exceeds its storage limit");
  return selected;
}

function resource(value: unknown, index: number): AttestationResource {
  const path = `campaign.resources[${index}]`;
  const input = record(value, path, ["id", "type", "name", "environmentId", "environmentName", "ownerId"]);
  const type = text(input.type, `${path}.type`).toLowerCase();
  const supportedType = RESOURCE_TYPES.find((candidate) => candidate === type);
  if (!supportedType) return fail(`${path}.type`, "unsupported resource type");
  return {
    id: text(input.id, `${path}.id`, false, 2000),
    type: supportedType,
    name: text(input.name, `${path}.name`, false, 400),
    environmentId: environmentId(input.environmentId, `${path}.environmentId`),
    environmentName: text(input.environmentName, `${path}.environmentName`, false, 200),
    ownerId: guid(input.ownerId, `${path}.ownerId`),
  };
}

export function attestationResourceKey(
  tenantId: string,
  resource: Pick<AttestationResource, "environmentId" | "type" | "id">,
): string {
  const type = text(resource.type, "resource.type").toLowerCase();
  if (!RESOURCE_TYPES.some((candidate) => candidate === type)) {
    return fail("resource.type", "unsupported resource type");
  }
  return JSON.stringify([
    guid(tenantId, "tenantId"),
    environmentId(resource.environmentId, "resource.environmentId"),
    type,
    text(resource.id, "resource.id", false, 2000).toLowerCase(),
  ]);
}

/** Validates portable data, not caller authorization or inventory completeness evidence. */
export function parseCampaignSeed(value: unknown): CampaignSeed {
  const input = record(value, "campaign", [
    "schemaVersion", "requestId", "tenantId", "title", "instructions", "capturedAt",
    "scope", "selection", "inventoryComplete", "resources", "query",
  ]);
  if (input.schemaVersion !== 1) return fail("campaign.schemaVersion", "unsupported version");
  if (input.inventoryComplete !== true) return fail("campaign.inventoryComplete", "complete source inventory is required");
  if (input.selection !== "all-matching" && input.selection !== "selected") {
    return fail("campaign.selection", "expected all-matching or selected");
  }
  const tenantId = guid(input.tenantId, "campaign.tenantId");
  const selectedScope = scope(input.scope);
  const capturedAt = text(input.capturedAt, "campaign.capturedAt");
  const capturedDate = new Date(capturedAt);
  if (!Number.isFinite(capturedDate.getTime()) || capturedDate.toISOString() !== capturedAt) {
    return fail("campaign.capturedAt", "expected a canonical UTC ISO timestamp");
  }
  if (!Array.isArray(input.resources) || !input.resources.length) {
    return fail("campaign.resources", "at least one assigned resource is required");
  }
  const resources = new Map<string, AttestationResource>();
  input.resources.forEach((value: unknown, index: number) => {
    const parsed = resource(value, index);
    if (selectedScope.kind === "selected" && !selectedScope.environmentIds.includes(parsed.environmentId)) {
      fail(`campaign.resources[${index}].environmentId`, "outside the selected scope");
    }
    const key = attestationResourceKey(tenantId, parsed);
    const previous = resources.get(key);
    if (previous && JSON.stringify({ ...previous, id: previous.id.toLowerCase() }) !==
      JSON.stringify({ ...parsed, id: parsed.id.toLowerCase() })) {
      fail(`campaign.resources[${index}]`, "conflicting snapshots for one resource");
    }
    if (!previous) resources.set(key, parsed);
  });
  return {
    schemaVersion: 1,
    requestId: guid(input.requestId, "campaign.requestId"),
    tenantId,
    title: text(input.title, "campaign.title", false, 200),
    instructions: text(input.instructions, "campaign.instructions", true, 20000),
    capturedAt,
    scope: selectedScope,
    selection: input.selection,
    inventoryComplete: true,
    resources: [...resources].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, row]) => row),
    ...(Object.hasOwn(input, "query") ? { query: parseQueryProvenance(input.query) } : {}),
  };
}

/** A request is not evidence that inventory ran, assignments exist, or automation is installed. */
export function parseCampaignQueryRequest(value: unknown): CampaignQueryRequest {
  const input = record(value, "campaign", [
    "schemaVersion", "populationMode", "requestId", "tenantId", "title", "instructions", "scope", "query",
  ]);
  if (input.schemaVersion !== 1) return fail("campaign.schemaVersion", "unsupported version");
  if (input.populationMode !== "query-request") {
    return fail("campaign.populationMode", "expected query-request");
  }
  return {
    schemaVersion: 1,
    populationMode: "query-request",
    requestId: guid(input.requestId, "campaign.requestId"),
    tenantId: guid(input.tenantId, "campaign.tenantId"),
    title: text(input.title, "campaign.title", false, 200),
    instructions: text(input.instructions, "campaign.instructions", true, 20000),
    scope: scope(input.scope),
    query: parseQueryProvenance(input.query),
  };
}

export function groupCampaignRecipients(value: unknown): CampaignRecipient[] {
  const seed = parseCampaignSeed(value);
  const recipients = new Map<string, AttestationResource[]>();
  for (const resource of seed.resources) {
    const owned = recipients.get(resource.ownerId) ?? [];
    owned.push(resource);
    recipients.set(resource.ownerId, owned);
  }
  return [...recipients].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([ownerId, resources]) => ({ ownerId, resources }));
}

/** The backend must derive the actor/time and enforce item access, cycle and finality. */
export function parseAttestationSubmission(value: unknown): AttestationSubmission {
  const input = record(value, "submission", [
    "schemaVersion", "requestId", "itemId", "cycle", "choice", "comment",
  ]);
  if (input.schemaVersion !== 1) return fail("submission.schemaVersion", "unsupported version");
  if (typeof input.cycle !== "number" || !Number.isSafeInteger(input.cycle) || input.cycle < 1) {
    return fail("submission.cycle", "expected a positive safe integer");
  }
  if (input.choice !== "keep" && input.choice !== "retire" && input.choice !== "not-mine") {
    return fail("submission.choice", "expected keep, retire or not-mine");
  }
  return {
    schemaVersion: 1,
    requestId: guid(input.requestId, "submission.requestId"),
    itemId: guid(input.itemId, "submission.itemId"),
    cycle: input.cycle,
    choice: input.choice,
    comment: text(input.comment, "submission.comment", true, 10000),
  };
}

function phase(value: unknown): AttestationPhase {
  if (value !== "preparing" && value !== "active" && value !== "closed" && value !== "failed") {
    return fail("response.phase", "unsupported campaign phase");
  }
  return value;
}

function instant(value: unknown, path: string): string {
  const parsed = text(value, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2})$/.test(parsed) ||
    !Number.isFinite(Date.parse(parsed))) return fail(path, "expected a timestamp");
  return parsed;
}

function positiveInteger(value: unknown, path: string, minimum = 1): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) {
    return fail(path, "expected a whole number within its allowed range");
  }
  return value;
}

export function parseAttestationItem(value: unknown): AttestationItemView {
  const input = record(value, "response.item", [
    "itemId", "campaignId", "campaignTitle", "instructions", "resourceId", "resourceName",
    "resourceType", "environmentId", "environmentName", "cycle", "isCurrent", "choice",
    "comment", "submittedAt", "campaignPhase", "ownerId", "submittedBy",
  ]);
  const resourceType = RESOURCE_TYPES.find((type) => type === input.resourceType);
  if (!resourceType) return fail("response.item.resourceType", "unsupported resource type");
  if (typeof input.isCurrent !== "boolean") return fail("response.item.isCurrent", "expected a current-cycle marker");
  if (input.choice !== null && input.choice !== "keep" && input.choice !== "retire" && input.choice !== "not-mine") {
    return fail("response.item.choice", "unsupported response choice");
  }
  const submittedAt = input.submittedAt === null ? null : instant(input.submittedAt, "response.item.submittedAt");
  if ((input.choice === null) !== (submittedAt === null)) {
    return fail("response.item", "inconsistent response and acceptance time");
  }
  return {
    itemId: guid(input.itemId, "response.item.itemId"),
    campaignId: guid(input.campaignId, "response.item.campaignId"),
    campaignTitle: text(input.campaignTitle, "response.item.campaignTitle"),
    instructions: text(input.instructions, "response.item.instructions", true),
    resourceId: text(input.resourceId, "response.item.resourceId"),
    resourceName: text(input.resourceName, "response.item.resourceName"),
    resourceType,
    environmentId: environmentId(input.environmentId, "response.item.environmentId"),
    environmentName: text(input.environmentName, "response.item.environmentName"),
    cycle: positiveInteger(input.cycle, "response.item.cycle"),
    isCurrent: input.isCurrent,
    choice: input.choice,
    comment: text(input.comment, "response.item.comment", true, 10000),
    submittedAt,
    campaignPhase: phase(input.campaignPhase),
    ...(Object.hasOwn(input, "ownerId") ? { ownerId: guid(input.ownerId, "response.item.ownerId") } : {}),
    ...(Object.hasOwn(input, "submittedBy") ? {
      submittedBy: input.submittedBy === null ? null : guid(input.submittedBy, "response.item.submittedBy"),
    } : {}),
  };
}

function nextPage(value: unknown): string | null {
  return value === null ? null : text(value, "response.nextPage");
}

export function parseAttestationIdentity(value: unknown): AttestationIdentity {
  const input = record(value, "response.identity", ["userId", "objectId", "displayName", "canAdminister"]);
  if (typeof input.canAdminister !== "boolean") return fail("response.identity.canAdminister", "expected a server-verified capability");
  return {
    userId: guid(input.userId, "response.identity.userId"),
    objectId: guid(input.objectId, "response.identity.objectId"),
    displayName: text(input.displayName, "response.identity.displayName"),
    canAdminister: input.canAdminister,
  };
}

export function parseAttestationItems(value: unknown): { items: AttestationItemView[]; nextPage: string | null } {
  const input = record(value, "response", ["items", "nextPage"]);
  if (!Array.isArray(input.items)) return fail("response.items", "expected an item page");
  return { items: input.items.map(parseAttestationItem), nextPage: nextPage(input.nextPage) };
}

export function parseAttestationCampaigns(value: unknown): { campaigns: AttestationCampaignView[]; nextPage: string | null } {
  const input = record(value, "response", ["campaigns", "nextPage"]);
  if (!Array.isArray(input.campaigns)) return fail("response.campaigns", "expected a campaign page");
  return {
    campaigns: input.campaigns.map((value: unknown) => {
      const campaign = record(value, "response.campaign", [
        "campaignId", "title", "phase", "expectedItems", "capturedAt", "populationMode",
        "scopeJson", "queryText", "createdAt",
      ]);
      if (campaign.populationMode !== "app-snapshot" && campaign.populationMode !== "query-request") {
        return fail("response.campaign.populationMode", "unsupported population mode");
      }
      return {
        campaignId: guid(campaign.campaignId, "response.campaign.campaignId"),
        title: text(campaign.title, "response.campaign.title"),
        phase: phase(campaign.phase),
        expectedItems: campaign.expectedItems === null ? null : positiveInteger(campaign.expectedItems, "response.campaign.expectedItems", 0),
        capturedAt: campaign.capturedAt === null ? null : instant(campaign.capturedAt, "response.campaign.capturedAt"),
        populationMode: campaign.populationMode,
        scopeJson: text(campaign.scopeJson, "response.campaign.scopeJson"),
        queryText: text(campaign.queryText, "response.campaign.queryText", true),
        createdAt: instant(campaign.createdAt, "response.campaign.createdAt"),
      };
    }),
    nextPage: nextPage(input.nextPage),
  };
}

export function parseAttestationCampaignReceipt(value: unknown): { campaignId: string; phase: AttestationPhase } {
  const input = record(value, "response", ["campaignId", "phase"]);
  return { campaignId: guid(input.campaignId, "response.campaignId"), phase: phase(input.phase) };
}

export function parseAttestationStageReceipt(value: unknown): { campaignId: string; stagedCount: number } {
  const input = record(value, "response", ["campaignId", "stagedCount"]);
  return {
    campaignId: guid(input.campaignId, "response.campaignId"),
    stagedCount: positiveInteger(input.stagedCount, "response.stagedCount", 0),
  };
}

export function parseAttestationSubmissionReceipt(value: unknown): { item: AttestationItemView } {
  const input = record(value, "response", ["item"]);
  return { item: parseAttestationItem(input.item) };
}

export function parseAttestationReopenReceipt(value: unknown): { itemId: string; cycle: number } {
  const input = record(value, "response", ["itemId", "cycle"]);
  return { itemId: guid(input.itemId, "response.itemId"), cycle: positiveInteger(input.cycle, "response.cycle") };
}
