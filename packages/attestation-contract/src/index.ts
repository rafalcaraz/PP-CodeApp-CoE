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

export interface ResourceNavigation {
  schemaVersion: 1;
  appModuleId?: string;
  logicalName?: string;
  subType?: string;
}

export interface AttestationResource {
  id: string;
  type: AttestationResourceType;
  name: string;
  environmentId: string;
  environmentName: string;
  ownerId: string;
  navigation?: ResourceNavigation | null;
}

export interface CampaignSeed {
  schemaVersion: 1;
  requestId: string;
  tenantId: string;
  title: string;
  instructions: string;
  description?: string;
  targetDate?: string | null;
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
  description?: string;
  targetDate?: string | null;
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
  targetDate?: string | null;
  resourceId: string;
  resourceName: string;
  resourceType: AttestationResourceType;
  environmentId: string;
  environmentName: string;
  navigation?: ResourceNavigation | null;
  navigationIssue?: string;
  cycle: number;
  isCurrent: boolean;
  choice: AttestationChoice | null;
  comment: string;
  submittedAt: string | null;
  campaignPhase: AttestationPhase;
  ownerId?: string;
  submittedBy?: string | null;
  responseKey?: string | null;
  responseRevision?: string | null;
  retirementObservation?: RetirementObservation | null;
}

export interface RetirementObservation {
  state: "still-present" | "not-found" | "unable";
  source: "power-platform-inventory";
  reason: "complete-inventory" | "inventory-unavailable" | "unsupported-type";
  responseKey: string;
  responseRevision: string;
  cycle: number;
  observedAt: string;
  actorId: string;
}

export interface AttestationCampaignView {
  campaignId: string;
  title: string;
  instructions?: string;
  description?: string;
  targetDate?: string | null;
  phase: AttestationPhase;
  expectedItems: number | null;
  capturedAt: string | null;
  populationMode: "app-snapshot" | "query-request";
  scopeJson: string;
  queryText: string;
  createdAt: string;
  notification?: CampaignNotificationView;
}

export interface CampaignNotificationRecipient { objectId: string; displayName: string; email: string }
export interface CampaignNotificationSnapshot {
  schemaVersion: 1;
  requestId: string;
  campaignId: string;
  campaignTitle: string;
  makerMessage: string;
  targetDate: string | null;
  makerLink: string | null;
  recipients: CampaignNotificationRecipient[];
}
export interface CampaignNotificationView {
  status: string;
  requestedAt: string | null;
  requestId: string | null;
  snapshot: CampaignNotificationSnapshot | null;
}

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

export function parseResourceNavigation(value: unknown): ResourceNavigation | null {
  if (value === undefined || value === null) return null;
  const input = record(value, "resource.navigation", ["schemaVersion", "appModuleId", "logicalName", "subType"]);
  if (input.schemaVersion !== 1) return fail("resource.navigation.schemaVersion", "unsupported version");
  return {
    schemaVersion: 1,
    ...(Object.hasOwn(input, "appModuleId") ? { appModuleId: guid(input.appModuleId, "resource.navigation.appModuleId") } : {}),
    ...(Object.hasOwn(input, "logicalName") ? { logicalName: text(input.logicalName, "resource.navigation.logicalName", false, 400) } : {}),
    ...(Object.hasOwn(input, "subType") ? { subType: text(input.subType, "resource.navigation.subType", false, 200) } : {}),
  };
}

function navigationView(value: unknown, issue?: unknown): Pick<AttestationItemView, "navigation" | "navigationIssue"> {
  try {
    if (issue !== undefined) return { navigation: null, navigationIssue: text(issue, "response.item.navigationIssue", false, 1000) };
    return { navigation: parseResourceNavigation(value) };
  } catch {
    return { navigation: null, navigationIssue: "Resource navigation metadata is invalid or uses an unsupported version." };
  }
}

export type AttestationResourceLink =
  | { kind: "direct" | "portal"; url: string; label: string; description: string }
  | { kind: "unavailable"; reason: string };

/** Derives current portal destinations, never a resource-existence or access claim. */
export function resolveAttestationResourceLink(input: {
  resourceId: string; resourceType: string; resourceName: string; environmentId: string;
  navigation?: ResourceNavigation | null; navigationIssue?: string;
}): AttestationResourceLink {
  const unavailable = (reason: string): AttestationResourceLink => ({ kind: "unavailable", reason });
  if (input.navigationIssue) return unavailable(input.navigationIssue);
  let env: string, resourceId: string, navigation: ResourceNavigation | null;
  const type = typeof input.resourceType === "string" ? input.resourceType.toLowerCase() : "";
  try {
    env = environmentId(input.environmentId, "resource.environmentId");
    navigation = parseResourceNavigation(input.navigation);
    // Inventory ARM IDs are accepted only for the exact captured environment and type.
    const raw = text(input.resourceId, "resource.id");
    const arm = /^\/providers\/Microsoft\.PowerPlatform\/environments\/([^/]+)\/providers\/([^/]+\/[^/]+)\/([^/]+)$/i.exec(raw);
    if (arm && (environmentId(arm[1], "resource.environmentId") !== env || arm[2].toLowerCase() !== type)) {
      return unavailable("The resource path does not match its captured environment and type.");
    }
    resourceId = guid(arm ? arm[3] : raw, "resource.id");
  } catch {
    return unavailable("The resource identifier, environment or navigation metadata is invalid or unsupported.");
  }
  const segment = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const apps = `https://make.powerapps.com/environments/${segment(env)}`;
  const appList = (): AttestationResourceLink => ({
    kind: "portal", url: `${apps}/apps`, label: "Browse apps in this environment",
    description: "Locate the app in the environment Apps list; this is not a direct resource link.",
  });
  const direct = (url: string, label: string): AttestationResourceLink => ({
    kind: "direct", url, label,
    description: "Opens the current resource portal, not a historical snapshot. Access and existence are not guaranteed.",
  });
  switch (type) {
    case "microsoft.powerapps/canvasapps":
    case "microsoft.powerapps/codeapps":
      return direct(`${apps}/apps/${segment(resourceId)}/details`, "Open in Power Apps");
    case "microsoft.powerapps/modeldrivenapps":
      if (!navigation?.appModuleId || !navigation.logicalName) return appList();
      if (typeof input.resourceName !== "string" || !input.resourceName.trim()) return unavailable("The model-driven app display name is missing.");
      if ([navigation.logicalName, input.resourceName].some((value) => value === "." || value === "..")) {
        return unavailable("The model-driven app routing context contains an invalid path segment.");
      }
      return direct(`${apps}/insights/${segment(navigation.appModuleId)}/${segment(navigation.logicalName)}/pivot/Details/${segment(input.resourceName)}/Model/`, "Open in Power Apps");
    case "microsoft.powerapps/apps":
      if (navigation?.subType === "appBuilderApp") return appList();
      if (navigation?.subType === "microsoftApp") return {
        kind: "portal", url: "https://managedapps.cloud.microsoft/", label: "Open My Managed Apps",
        description: "Locate the app in My Managed Apps; this portal-level link does not open the specific resource.",
      };
      return unavailable("This app's subtype does not have a supported resource destination.");
    case "microsoft.powerautomate/cloudflows":
      return direct(`https://make.powerautomate.com/environments/${segment(env)}/flows/${segment(resourceId)}/details`, "Open in Power Automate");
    case "microsoft.copilotstudio/agents":
      return direct(`https://copilotstudio.microsoft.com/environments/${segment(env)}/bots/${segment(resourceId)}/overview`, "Open in Copilot Studio");
    default:
      return unavailable("No supported resource destination is available for this resource type.");
  }
}

export function parseCampaignTargetDate(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1753-01-01" ||
    !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    return fail("campaign.targetDate", "expected a valid calendar date (YYYY-MM-DD)");
  }
  return value;
}

export function formatCampaignTargetDate(value: string | null | undefined): string {
  const date = parseCampaignTargetDate(value);
  return date ? new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    timeZone: "UTC", year: "numeric", month: "short", day: "numeric",
  }) : "No target date";
}

export function campaignTargetDateStatus(value: string | null | undefined, now = new Date()):
  "no-date" | "overdue" | "today" | "due-soon" | "upcoming" {
  const date = parseCampaignTargetDate(value);
  if (!date) return "no-date";
  const calendar = (day: Date) => `${day.getFullYear().toString().padStart(4, "0")}-${(day.getMonth() + 1).toString().padStart(2, "0")}-${day.getDate().toString().padStart(2, "0")}`;
  const today = calendar(now), soon = new Date(now);
  soon.setDate(soon.getDate() + 7);
  return date < today ? "overdue" : date === today ? "today" : date <= calendar(soon) ? "due-soon" : "upcoming";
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
  const input = record(value, path, ["id", "type", "name", "environmentId", "environmentName", "ownerId", "navigation"]);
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
    ...(input.navigation != null ? { navigation: parseResourceNavigation(input.navigation) } : {}),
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
    "scope", "selection", "inventoryComplete", "resources", "query", "description", "targetDate",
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
    ...(Object.hasOwn(input, "description") ? { description: text(input.description, "campaign.description", true, 20000) } : {}),
    ...(Object.hasOwn(input, "targetDate") ? { targetDate: parseCampaignTargetDate(input.targetDate) } : {}),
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
    "schemaVersion", "populationMode", "requestId", "tenantId", "title", "instructions", "scope", "query", "description", "targetDate",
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
    ...(Object.hasOwn(input, "description") ? { description: text(input.description, "campaign.description", true, 20000) } : {}),
    ...(Object.hasOwn(input, "targetDate") ? { targetDate: parseCampaignTargetDate(input.targetDate) } : {}),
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

/** Validates the app submission; Dataverse independently enforces row permissions. */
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

export function parseCampaignNotificationSnapshot(value: unknown): CampaignNotificationSnapshot {
  const input = record(value, "notification", ["schemaVersion", "requestId", "campaignId", "campaignTitle", "makerMessage",
    "targetDate", "makerLink", "recipients"]);
  if (input.schemaVersion !== 1 || !Array.isArray(input.recipients) || !input.recipients.length) {
    return fail("notification", "expected a versioned nonempty recipient snapshot");
  }
  const owners = new Set<string>(), emails = new Set<string>();
  const recipients = input.recipients.map((value: unknown) => {
    const row = record(value, "notification.recipient", ["objectId", "displayName", "email"]);
    const objectId = guid(row.objectId, "notification.recipient.objectId");
    const email = text(row.email, "notification.recipient.email", false, 254).toLowerCase();
    if (!/^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/.test(email) ||
      owners.has(objectId) || emails.has(email)) return fail("notification.recipients", "invalid or duplicate recipient");
    owners.add(objectId); emails.add(email);
    return { objectId, email, displayName: text(row.displayName, "notification.recipient.displayName", false, 400) };
  });
  let makerLink: string | null = null;
  if (input.makerLink !== null) {
    makerLink = text(input.makerLink, "notification.makerLink", false, 2000);
    let url: URL;
    try { url = new URL(makerLink); } catch { return fail("notification.makerLink", "expected an HTTPS maker link"); }
    if (url.protocol !== "https:" || url.username || url.password) return fail("notification.makerLink", "expected an HTTPS maker link without credentials");
  }
  const snapshot: CampaignNotificationSnapshot = {
    schemaVersion: 1, requestId: guid(input.requestId, "notification.requestId"),
    campaignId: guid(input.campaignId, "notification.campaignId"),
    campaignTitle: text(input.campaignTitle, "notification.campaignTitle", false, 200),
    makerMessage: text(input.makerMessage, "notification.makerMessage", true, 20000),
    targetDate: parseCampaignTargetDate(input.targetDate), makerLink, recipients,
  };
  if (JSON.stringify(snapshot).length > 1000000) return fail("notification", "recipient snapshot exceeds its storage limit");
  return snapshot;
}

export function parseCampaignNotification(value: unknown): CampaignNotificationView {
  const input = record(value, "notification", ["status", "requestedAt", "requestId", "snapshot"]);
  return {
    status: text(input.status, "notification.status", false, 40),
    requestedAt: input.requestedAt === null ? null : instant(input.requestedAt, "notification.requestedAt"),
    requestId: input.requestId === null ? null : guid(input.requestId, "notification.requestId"),
    snapshot: input.snapshot === null ? null : parseCampaignNotificationSnapshot(input.snapshot),
  };
}

export function parseAttestationItem(value: unknown): AttestationItemView {
  const input = record(value, "response.item", [
    "itemId", "campaignId", "campaignTitle", "instructions", "resourceId", "resourceName",
    "resourceType", "environmentId", "environmentName", "cycle", "isCurrent", "choice",
    "comment", "submittedAt", "campaignPhase", "ownerId", "submittedBy",
    "responseKey", "responseRevision", "retirementObservation", "targetDate", "navigation", "navigationIssue",
  ]);
  const resourceType = RESOURCE_TYPES.find((type) => type === input.resourceType);
  if (!resourceType) return fail("response.item.resourceType", "unsupported resource type");
  if (typeof input.isCurrent !== "boolean") return fail("response.item.isCurrent", "expected a current-cycle marker");
  if (input.choice !== null && input.choice !== "keep" && input.choice !== "retire" && input.choice !== "not-mine") {
    return fail("response.item.choice", "unsupported response choice");
  }
  const submittedAt = input.submittedAt === null ? null : instant(input.submittedAt, "response.item.submittedAt");
  return {
    itemId: guid(input.itemId, "response.item.itemId"),
    campaignId: guid(input.campaignId, "response.item.campaignId"),
    campaignTitle: text(input.campaignTitle, "response.item.campaignTitle"),
    instructions: text(input.instructions, "response.item.instructions", true),
    ...(Object.hasOwn(input, "targetDate") ? { targetDate: parseCampaignTargetDate(input.targetDate) } : {}),
    resourceId: text(input.resourceId, "response.item.resourceId"),
    resourceName: text(input.resourceName, "response.item.resourceName"),
    resourceType,
    ...(Object.hasOwn(input, "navigation") || Object.hasOwn(input, "navigationIssue") ?
      navigationView(input.navigation, input.navigationIssue) : {}),
    environmentId: environmentId(input.environmentId, "response.item.environmentId"),
    environmentName: text(input.environmentName, "response.item.environmentName"),
    cycle: positiveInteger(input.cycle, "response.item.cycle"),
    isCurrent: input.isCurrent,
    choice: input.choice,
    comment: text(input.comment, "response.item.comment", true, 10000),
    submittedAt,
    campaignPhase: phase(input.campaignPhase),
    ...(Object.hasOwn(input, "responseKey") ? {
      responseKey: input.responseKey === null ? null : guid(input.responseKey, "response.item.responseKey"),
    } : {}),
    ...(Object.hasOwn(input, "responseRevision") ? {
      responseRevision: input.responseRevision === null ? null : guid(input.responseRevision, "response.item.responseRevision"),
    } : {}),
    ...(Object.hasOwn(input, "retirementObservation") ? {
      retirementObservation: parseRetirementObservation(input.retirementObservation),
    } : {}),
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
  if (typeof input.canAdminister !== "boolean") return fail("response.identity.canAdminister", "expected a role-selection flag");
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
        "scopeJson", "queryText", "createdAt", "instructions", "description", "targetDate", "notification",
      ]);
      if (campaign.populationMode !== "app-snapshot" && campaign.populationMode !== "query-request") {
        return fail("response.campaign.populationMode", "unsupported population mode");
      }
      return {
        campaignId: guid(campaign.campaignId, "response.campaign.campaignId"),
        title: text(campaign.title, "response.campaign.title"),
        instructions: text(campaign.instructions ?? "", "response.campaign.instructions", true, 20000),
        description: text(campaign.description ?? "", "response.campaign.description", true, 20000),
        targetDate: parseCampaignTargetDate(campaign.targetDate),
        ...(Object.hasOwn(campaign, "notification") ? { notification: parseCampaignNotification(campaign.notification) } : {}),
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

export function parseRetirementObservation(value: unknown): RetirementObservation | null {
  if (value === null) return null;
  const input = record(value, "observation", ["state", "source", "reason", "responseKey", "responseRevision", "cycle", "observedAt", "actorId"]);
  if (input.state !== "still-present" && input.state !== "not-found" && input.state !== "unable") return fail("observation.state", "unsupported state");
  if (input.source !== "power-platform-inventory") return fail("observation.source", "unsupported source");
  if (input.reason !== "complete-inventory" && input.reason !== "inventory-unavailable" && input.reason !== "unsupported-type") {
    return fail("observation.reason", "unsupported reason");
  }
  if ((input.state === "unable") === (input.reason === "complete-inventory")) return fail("observation", "inconsistent state and reason");
  return {
    state: input.state, source: input.source, reason: input.reason,
    responseKey: guid(input.responseKey, "observation.responseKey"),
    responseRevision: guid(input.responseRevision, "observation.responseRevision"),
    cycle: positiveInteger(input.cycle, "observation.cycle"),
    observedAt: instant(input.observedAt, "observation.observedAt"), actorId: guid(input.actorId, "observation.actorId"),
  };
}

export function currentRetirementObservation(item: AttestationItemView): RetirementObservation | null {
  const observation = item.retirementObservation;
  return item.isCurrent && item.choice === "retire" && observation?.responseKey === item.responseKey &&
    observation?.responseRevision === item.responseRevision &&
    observation?.cycle === item.cycle ? observation : null;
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
