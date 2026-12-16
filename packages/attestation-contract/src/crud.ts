import {
  parseAttestationCampaigns, parseAttestationIdentity, parseAttestationItem,
  parseAttestationSubmission, parseCampaignSeed, attestationResourceKey, parseRetirementObservation, parseCampaignTargetDate,
  parseCampaignNotificationSnapshot, parseCampaignNotification,
} from "./index.ts";
import type { AttestationSubmission, CampaignSeed, CampaignNotificationRecipient } from "./index.ts";
import { currentRetirementObservation } from "./index.ts";
import type { AttestationItemView, RetirementObservation } from "./index.ts";
import { createOutreachClient } from "./outreach-store.ts";

type Row = Record<string, unknown>;
export interface AttestationListOptions {
  filter?: string; expand?: string[]; page?: string; apply?: string; orderBy?: string[];
  select?: string[]; top?: number;
}
export interface AttestationBatchUpdate { id: string; changes: Row; etag: string }
export interface BulkReviewEntry { before: AttestationItemView; submission: AttestationSubmission }
export interface BulkReviewResult {
  saved: AttestationItemView[];
  failed: { itemId: string; error: string }[];
  notSent: string[];
  warnings: string[];
  cancelled: boolean;
}
export interface BulkReviewProgress { processed: number; total: number; saved: number }
export const ATTESTATION_BATCH_SIZE = 50;
export class AttestationOwnerAccessError extends Error {
  readonly campaignId: string;
  readonly ownerObjectId: string;
  readonly ownerUserId: string;
  readonly acknowledged: number;
  readonly total: number;
  readonly technicalDetails: string;
  constructor(context: { campaignId: string; ownerObjectId: string; ownerUserId: string; acknowledged: number; total: number }, details: string) {
    super("The intended owner needs Dataverse maker permissions before assignment.");
    this.name = "AttestationOwnerAccessError";
    this.campaignId = context.campaignId;
    this.ownerObjectId = context.ownerObjectId;
    this.ownerUserId = context.ownerUserId;
    this.acknowledged = context.acknowledged;
    this.total = context.total;
    this.technicalDetails = details;
  }
}
function ownerPrivilegeFailure(error: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  if (typeof error === "string") return /\b0x80042f09\b/i.test(error) ||
    /Read Privilege Check For Owner[\s\S]*prvReadmsftcsa_AttestationItem/i.test(error);
  if (!error || typeof error !== "object") return false;
  return ("code" in error && String(error.code).toLowerCase() === "0x80042f09") ||
    ("message" in error && ownerPrivilegeFailure(error.message, depth + 1)) ||
    ("error" in error && ownerPrivilegeFailure(error.error, depth + 1));
}
export interface AttestationRows {
  list(table: string, options: AttestationListOptions): Promise<{ rows: Row[]; nextPage?: string }>;
  get(table: string, id: string): Promise<Row>;
  create(table: string, row: Row): Promise<void>;
  update(table: string, id: string, changes: Row): Promise<void>;
  updateConditional?(table: string, id: string, changes: Row, etag: string): Promise<void>;
  delete?(table: string, id: string): Promise<void>;
  updateBatch?(table: string, updates: AttestationBatchUpdate[]): Promise<void>;
}
/** Extract transport metadata only. Never navigate to or request a returned URL. */
export function attestationContinuation(nextLink: string | undefined, table: string, options: AttestationListOptions): string | undefined {
  if (!nextLink) return undefined;
  const unsupported = () => new Error("Dataverse returned an unsupported continuation link. Refresh before continuing.");
  let link: URL;
  try { link = new URL(nextLink, "https://continuation.invalid"); } catch { throw unsupported(); }
  if (link.username || link.password || link.hash) throw unsupported();
  const wrapped = link.searchParams.has("next");
  if (wrapped) {
    if (link.protocol !== "https:" || !link.hostname.endsWith(".azure-apihub.net") ||
      !/^\/apim\/commondataserviceforapps\/[^/]+\/nextLink$/i.test(link.pathname)) throw unsupported();
    const inner = link.searchParams.get("next");
    if (!inner || !/^\/?api\/data\/v\d+\.\d+\//.test(inner)) throw unsupported();
    try { link = new URL(inner.replace(/^\//, ""), "https://continuation.invalid/"); } catch { throw unsupported(); }
  }
  if (!/^\/api\/data\/v\d+\.\d+\/[^/]+$/.test(link.pathname) ||
    link.pathname.split("/").at(-1)?.toLowerCase() !== table.toLowerCase() ||
    (link.protocol !== "https:") || link.hash) throw unsupported();
  for (const [key, expected] of [["$filter", options.filter], ["$apply", options.apply], ["$expand", options.expand?.join(",")]] as const) {
    const returned = link.searchParams.get(key);
    if ((returned !== null && returned !== (expected ?? "")) || (wrapped && expected && returned !== expected)) throw unsupported();
  }
  const tokens = link.searchParams.getAll("$skiptoken");
  if (tokens.length !== 1 || !tokens[0]) throw unsupported();
  return tokens[0];
}
const campaigns = "msftcsa_attestationcampaigns", items = "msftcsa_attestationitems";
const phases = ["preparing", "active", "closed", "failed"] as const;
const decisions = ["keep", "retire", "not-mine"] as const;
const firstOption = 937670000;
function targetDate(value: unknown) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0{1,7})?Z$/.test(value)) value = value.slice(0, 10);
  return parseCampaignTargetDate(value);
}
function targetDateValue(value: string | null | undefined) {
  return parseCampaignTargetDate(value);
}
function responseChanges(submission: AttestationSubmission, revision: string): Row {
  return {
    msftcsa_decision: firstOption + decisions.indexOf(submission.choice),
    msftcsa_comment: submission.comment, msftcsa_submissionkey: submission.requestId,
    msftcsa_submittedon: new Date().toISOString(), msftcsa_responserevision: revision,
    msftcsa_retirementobservation: null, msftcsa_retirementstate: null, msftcsa_observedresponserevision: null,
  };
}
function matchesSubmission(row: AttestationItemView, submission: AttestationSubmission, revision: string) {
  return row.itemId === submission.itemId && row.cycle === submission.cycle && row.isCurrent &&
    row.choice === submission.choice && row.comment === submission.comment && !!row.submittedAt &&
    row.responseKey === submission.requestId && row.responseRevision === revision;
}
const errorText = (error: unknown) => error instanceof Error ? error.message :
  error && typeof error === "object" && "message" in error ? String(error.message) : "The bulk response request failed.";
export interface AssignmentFilters {
  ownerId?: string;
  environmentId?: string;
  resourceType?: string;
  choice?: "keep" | "retire" | "not-mine" | "pending";
  retirementState?: "still-present" | "not-found" | "unable" | "not-checked";
}
export interface CampaignGroup {
  campaignId: string; ownerId: string; environmentId: string; environmentName: string;
  resourceType: string; choice: "keep" | "retire" | "not-mine" | null;
  assigned: number; lastResponse: string | null;
  retirementState: "still-present" | "not-found" | "unable" | null;
}
function escapeLiteral(value: string) { return value.replaceAll("'", "''"); }
function parseCampaignGroup(row: Row, campaignId: string): CampaignGroup {
  const choice = row.msftcsa_decision == null ? null :
    typeof row.msftcsa_decision === "number" ? decisions[row.msftcsa_decision - firstOption] : undefined;
  const retirementState = row.msftcsa_retirementstate ?? null;
  if ((retirementState !== null && retirementState !== "still-present" && retirementState !== "not-found" && retirementState !== "unable") ||
    (choice !== "retire" && retirementState !== null) ||
    choice === undefined || !Number.isSafeInteger(row.assigned) || (row.assigned as number) < 1 ||
    typeof row.msftcsa_environmentkey !== "string" || typeof row.msftcsa_environmentname !== "string" ||
    typeof row.msftcsa_resourcetype !== "string" ||
    (row.lastResponse != null && (typeof row.lastResponse !== "string" || !Number.isFinite(Date.parse(row.lastResponse))))) {
    throw new Error("Dataverse returned invalid aggregate counts. No completion total is available.");
  }
  return {
    campaignId, ownerId: id(row.msftcsa_responsibleobjectkey),
    environmentId: row.msftcsa_environmentkey, environmentName: row.msftcsa_environmentname,
    resourceType: row.msftcsa_resourcetype, choice, retirementState, assigned: row.assigned as number,
    lastResponse: row.lastResponse == null ? null : row.lastResponse as string,
  };
}
export function responseCounts(groups: CampaignGroup[]) {
  const counts = { assigned: 0, answered: 0, keep: 0, retire: 0, notMine: 0, pending: 0, lastResponse: null as string | null,
    retirement: { notChecked: 0, stillPresent: 0, notFound: 0, unable: 0 } };
  for (const group of groups) {
    counts.assigned += group.assigned;
    if (group.choice) counts.answered += group.assigned;
    const key = group.choice === "not-mine" ? "notMine" : group.choice ?? "pending";
    counts[key] += group.assigned;
    if (group.choice === "retire") {
      const state = group.retirementState === "still-present" ? "stillPresent" : group.retirementState === "not-found" ? "notFound" :
        group.retirementState === "unable" ? "unable" : "notChecked";
      counts.retirement[state] += group.assigned;
    }
    if (group.lastResponse && (!counts.lastResponse || group.lastResponse > counts.lastResponse)) counts.lastResponse = group.lastResponse;
  }
  return counts;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Dataverse did not return a valid record identity.");
  }
  return value.toLowerCase();
}
function phase(value: unknown) {
  const result = typeof value === "number" ? phases[value - firstOption] : undefined;
  if (!result) throw new Error("Dataverse returned an unsupported campaign phase.");
  return result;
}
function item(row: Row) {
  const decision = row.msftcsa_decision;
  const choice = decision === null || decision === undefined ? null :
    typeof decision === "number" ? decisions[decision - firstOption] : undefined;
  if (choice === undefined) throw new Error("Dataverse returned an unsupported response.");
  let navigation: unknown = row.msftcsa_resourcenavigation ?? null;
  if (typeof navigation === "string") {
    try { navigation = JSON.parse(navigation); } catch { /* The item parser retains an unavailable reason without blocking responses. */ }
  }
  return parseAttestationItem({
    itemId: row.msftcsa_attestationitemid, campaignId: row._msftcsa_campaign_value,
    campaignTitle: row.msftcsa_campaigntitle, instructions: row.msftcsa_campaigninstructions ?? "",
    targetDate: targetDate(row.msftcsa_campaigntargetdate),
    campaignPhase: phase(row.msftcsa_campaignphase), resourceId: row.msftcsa_resourceidentifier,
    resourceName: row.msftcsa_resourcename, resourceType: row.msftcsa_resourcetype,
    navigation,
    environmentId: row.msftcsa_environmentkey, environmentName: row.msftcsa_environmentname,
    ownerId: row.msftcsa_responsibleobjectkey, cycle: row.msftcsa_cycle,
    isCurrent: row.msftcsa_iscurrent, choice, comment: row.msftcsa_comment ?? "",
    submittedAt: row.msftcsa_submittedon ?? null, submittedBy: row._msftcsa_submittedby_value ?? null,
    responseKey: row.msftcsa_submissionkey ?? null,
    responseRevision: row.msftcsa_responserevision ?? row.msftcsa_submissionkey ?? null,
    retirementObservation: typeof row.msftcsa_retirementobservation === "string" ?
      JSON.parse(row.msftcsa_retirementobservation) : null,
  });
}
function notification(row: Row) {
  return parseCampaignNotification({
    status: row.msftcsa_notificationstatus ?? "not-requested",
    requestedAt: row.msftcsa_notificationrequestedon ?? null,
    requestId: row.msftcsa_notificationrequestkey ?? null,
    snapshot: typeof row.msftcsa_notificationrecipients === "string" ? JSON.parse(row.msftcsa_notificationrecipients) : null,
  });
}
function records(value: unknown): Row[] {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("Dataverse did not return the requested security-role information.");
  }
  return value;
}

export function createAttestationRowsClient(store: AttestationRows) {
  async function all(table: string, filter?: string, expand?: string[], select?: string[]) {
    const rows: Row[] = [], pages = new Set<string>();
    const seen = new Set<string>();
    const key = table === campaigns ? "msftcsa_attestationcampaignid" : table === items ? "msftcsa_attestationitemid" :
      table === "teams" ? "teamid" : "systemuserid";
    let page: string | undefined;
    do {
      const result = await store.list(table, { filter, expand, page, select });
      for (const row of result.rows) {
        const rowId = id(row[key]);
        if (seen.has(rowId)) throw new Error("Dataverse repeated a row. Refresh before continuing.");
        seen.add(rowId);
        rows.push(row);
      }
      page = result.nextPage;
      if (page && pages.has(page)) throw new Error("Dataverse repeated a page. Refresh before continuing.");
      if (page) pages.add(page);
    } while (page);
    return rows;
  }
  async function identity() {
    const users = await all("systemusers", "Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')", [
      "systemuserroles_association($select=name)",
    ]);
    if (users.length !== 1) throw new Error("Dataverse did not identify its current connection user.");
    const user = users[0];
    const teams = await all("teams",
      `teammembership_association/any(member:member/systemuserid eq ${id(user.systemuserid)})`,
      ["teamroles_association($select=name)"]);
    const roles = [...records(user.systemuserroles_association),
      ...teams.flatMap((team) => records(team.teamroles_association))];
    // This selects the experience only. Dataverse privileges and table validation
    // independently authorize every read and write.
    return parseAttestationIdentity({
      userId: user.systemuserid, objectId: user.azureactivedirectoryobjectid,
      displayName: user.fullname, canAdminister: roles.some((role) =>
        role.name === "System Administrator" || role.name === "Maker Attestation Administrator"),
    });
  }
  async function track(campaignId: string) {
    return (await all(items, `_msftcsa_campaign_value eq ${id(campaignId)}`)).map(item);
  }
  async function administrator() {
    const caller = await identity();
    if (!caller.canAdminister) throw new Error("Campaign administration requires an administrator account.");
    return caller;
  }
  async function responsibleUser(objectId: string) {
    const rows = await all("systemusers", `azureactivedirectoryobjectid eq ${id(objectId)}`);
    const user = rows[0];
    if (rows.length !== 1 || user.isdisabled !== false || user.applicationid ||
      (user.accessmode !== 0 && user.accessmode !== 1)) {
      throw new Error("The captured maker needs one enabled interactive Dataverse user before assignment.");
    }
    return id(user.systemuserid);
  }
  async function assignmentKey(seed: CampaignSeed, resource: CampaignSeed["resources"][number]) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(attestationResourceKey(seed.tenantId, resource)));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  async function activateAssignments(campaignId: string) {
    for (const row of await track(campaignId)) {
      if (row.campaignPhase !== "active") await store.update(items, row.itemId, { msftcsa_campaignphase: firstOption + 1 });
    }
    if ((await track(campaignId)).some((row) => row.campaignPhase !== "active")) {
      throw new Error("Campaign is active but assignment context is incomplete. Retry the same creation request.");
    }
  }
  async function campaignList() {
    const rows = await all(campaigns, undefined, undefined, [
      "msftcsa_attestationcampaignid", "msftcsa_name", "msftcsa_instructions", "msftcsa_description", "msftcsa_targetdate",
      "msftcsa_phase", "msftcsa_expecteditems", "msftcsa_capturediso", "msftcsa_capturedon", "msftcsa_populationmode",
      "msftcsa_sourcescope", "msftcsa_querytext", "createdon", "msftcsa_notificationstatus", "msftcsa_notificationrequestedon",
      "msftcsa_notificationrequestkey",
    ]);
    if (rows.some((row) => row.msftcsa_populationmode !== firstOption && row.msftcsa_populationmode !== firstOption + 1)) {
      throw new Error("Dataverse returned an unsupported population mode.");
    }
    return parseAttestationCampaigns({ campaigns: rows.map((row) => ({
      campaignId: row.msftcsa_attestationcampaignid, title: row.msftcsa_name,
      instructions: row.msftcsa_instructions ?? "",
      description: row.msftcsa_description ?? "", targetDate: targetDate(row.msftcsa_targetdate),
      notification: notification(row),
      phase: phase(row.msftcsa_phase), expectedItems: row.msftcsa_expecteditems ?? null,
      capturedAt: row.msftcsa_capturediso ?? row.msftcsa_capturedon ?? null,
      populationMode: row.msftcsa_populationmode === firstOption ? "app-snapshot" : "query-request",
      scopeJson: row.msftcsa_sourcescope, queryText: row.msftcsa_querytext ?? "", createdAt: row.createdon,
    })), nextPage: null }).campaigns;
  }
  async function deletionStatus(campaignId: string) {
    const parents = await all(campaigns, `msftcsa_attestationcampaignid eq ${id(campaignId)}`);
    const children = await track(campaignId);
    return { campaignPresent: parents.length > 0, remainingCycles: children.length,
      complete: parents.length === 0 && children.length === 0 };
  }
  async function checkSchema(includeCampaign = true) {
    try {
      if (includeCampaign) await store.list(campaigns, { select: ["msftcsa_attestationcampaignid", "msftcsa_description", "msftcsa_targetdate",
        "msftcsa_notificationstatus", "msftcsa_notificationrequestedon", "msftcsa_notificationrequestkey", "msftcsa_notificationrecipients"], top: 1 });
      await store.list(items, { select: ["msftcsa_attestationitemid", "msftcsa_campaigntargetdate", "msftcsa_resourcenavigation",
        "msftcsa_retirementstate", "msftcsa_retirementobservation", "msftcsa_responserevision", "msftcsa_observedresponserevision"], top: 1 });
    } catch (error) {
      throw new Error(`Attestation backend schema could not be verified. Install the matching MakerAttestation additive schema (including Item msftcsa_resourcenavigation), then retry. Check read permissions if already upgraded. ${errorText(error)}`);
    }
  }
  function capturedResourceMatches(row: AttestationItemView, resource: CampaignSeed["resources"][number]) {
    return row.resourceId === resource.id && row.resourceType === resource.type &&
      row.environmentId === resource.environmentId && row.ownerId === resource.ownerId &&
      row.resourceName === resource.name && row.environmentName === resource.environmentName &&
      !row.navigationIssue && JSON.stringify(row.navigation ?? null) === JSON.stringify(resource.navigation ?? null);
  }
  return {
    ...createOutreachClient(store, {
      administrator,
      async currentItems(campaignId) {
        return (await all(items, `_msftcsa_campaign_value eq ${id(campaignId)} and msftcsa_iscurrent eq true`)).map(item);
      },
      users: (objectId) => all("systemusers", `azureactivedirectoryobjectid eq ${id(objectId)}`, undefined,
        ["systemuserid", "azureactivedirectoryobjectid", "fullname", "internalemailaddress", "isdisabled", "accessmode", "applicationid"]),
    }),
    identity,
    campaigns: campaignList,
    track,
    deletionStatus,
    checkSchema,
    async requestMakerNotification(input: {
      campaignId: string; requestId: string; recipients: CampaignNotificationRecipient[]; makerLink: string | null;
    }) {
      await administrator();
      const campaignId = id(input.campaignId), parent = await store.get(campaigns, campaignId);
      if (phase(parent.msftcsa_phase) !== "active") throw new Error("Only an active campaign can request maker notification.");
      const snapshot = parseCampaignNotificationSnapshot({
        schemaVersion: 1, campaignId, requestId: input.requestId, recipients: input.recipients,
        campaignTitle: parent.msftcsa_name, makerMessage: parent.msftcsa_instructions ?? "",
        targetDate: targetDate(parent.msftcsa_targetdate), makerLink: input.makerLink,
      });
      const current = await all(items, `_msftcsa_campaign_value eq ${campaignId} and msftcsa_iscurrent eq true`,
        undefined, ["msftcsa_attestationitemid", "msftcsa_responsibleobjectkey"]);
      const owners = new Set(current.map((row) => id(row.msftcsa_responsibleobjectkey)));
      if (snapshot.recipients.some((row) => !owners.has(row.objectId))) throw new Error("A notification recipient is outside the current campaign assignments. Resolve contacts again.");
      const body = JSON.stringify(snapshot);
      if (parent.msftcsa_notificationrequestkey === snapshot.requestId) {
        if (parent.msftcsa_notificationrecipients !== body) throw new Error("This notification request ID already has a different recipient snapshot.");
        const previous = notification(parent);
        if (!previous.requestedAt) throw new Error("The existing notification request has no recorded request time. Refresh before requesting again.");
        return previous;
      }
      await store.update(campaigns, campaignId, {
        msftcsa_notificationstatus: "requested", msftcsa_notificationrequestkey: snapshot.requestId,
        msftcsa_notificationrequestedon: new Date().toISOString(), msftcsa_notificationrecipients: body,
      });
      const saved = await store.get(campaigns, campaignId), receipt = notification(saved);
      if (receipt.requestId !== snapshot.requestId || !receipt.requestedAt || saved.msftcsa_notificationrecipients !== body) {
        throw new Error("The notification request was not confirmed. No email was sent by this app; refresh before retrying the same request.");
      }
      return receipt;
    },
    async groups(campaignId: string): Promise<CampaignGroup[]> {
      const scopedId = id(campaignId);
      const filter = `msftcsa_iscurrent eq true and _msftcsa_campaign_value eq ${scopedId}`;
      const keyOf = (group: CampaignGroup) => JSON.stringify([group.ownerId, group.environmentId, group.resourceType, group.choice]);
      async function readGroups(observed: boolean) {
        const validRevision = "(msftcsa_observedresponserevision eq msftcsa_responserevision or (msftcsa_responserevision eq null and msftcsa_observedresponserevision eq msftcsa_submissionkey))";
        const scope = observed ? `${filter} and msftcsa_decision eq ${firstOption + 1} and msftcsa_retirementstate ne null and msftcsa_observedresponserevision ne null and ${validRevision}` : filter;
        const apply = `filter(${scope})/groupby((msftcsa_responsibleobjectkey,msftcsa_environmentkey,msftcsa_environmentname,msftcsa_resourcetype,msftcsa_decision${observed ? ",msftcsa_retirementstate" : ""}),aggregate($count as assigned,msftcsa_submittedon with max as lastResponse))`;
        const result: CampaignGroup[] = [], pages = new Set<string>(), keys = new Set<string>();
        let page: string | undefined;
        do {
          const response = await store.list(items, { apply, page });
          for (const row of response.rows) {
            const group = parseCampaignGroup(observed ? row : { ...row, msftcsa_retirementstate: null }, scopedId);
            if (observed && (group.choice !== "retire" || group.retirementState === null)) throw new Error("Dataverse returned an observation outside the requested Retire scope.");
            const key = JSON.stringify([keyOf(group), group.retirementState]);
            if (keys.has(key)) throw new Error("Dataverse repeated an aggregate group. Counts are unavailable.");
            keys.add(key); result.push(group);
          }
          page = response.nextPage;
          if (page && pages.has(page)) throw new Error("Dataverse repeated an aggregate page. Counts are unavailable.");
          if (page) pages.add(page);
        } while (page);
        return result;
      }
      const totals = await readGroups(false);
      if (!totals.some((group) => group.choice === "retire")) return totals;
      const observed = await readGroups(true);
      for (const group of observed) {
        const total = totals.find((row) => keyOf(row) === keyOf(group));
        if (!total || total.assigned < group.assigned) throw new Error("Responses changed while counts were loading. Refresh before using these totals.");
        total.assigned -= group.assigned;
      }
      return [...totals.filter((row) => row.assigned > 0), ...observed];
    },
    async itemPage(campaignId: string, history = false, page?: string, filters: AssignmentFilters = {}) {
      const filter = [`_msftcsa_campaign_value eq ${id(campaignId)}`, `msftcsa_iscurrent eq ${!history}`];
      if (filters.ownerId) filter.push(`msftcsa_responsibleobjectkey eq '${id(filters.ownerId)}'`);
      if (filters.environmentId) filter.push(`msftcsa_environmentkey eq '${escapeLiteral(filters.environmentId)}'`);
      if (filters.resourceType) filter.push(`msftcsa_resourcetype eq '${escapeLiteral(filters.resourceType)}'`);
      if (filters.choice === "pending") filter.push("msftcsa_decision eq null");
      else if (filters.choice) filter.push(`msftcsa_decision eq ${firstOption + decisions.indexOf(filters.choice)}`);
      if (filters.retirementState) {
        if (filters.choice !== "retire") throw new Error("Retirement outcome filters require the Retire response filter.");
        const validRevision = "(msftcsa_observedresponserevision eq msftcsa_responserevision or (msftcsa_responserevision eq null and msftcsa_observedresponserevision eq msftcsa_submissionkey))";
        filter.push(filters.retirementState === "not-checked" ?
          "(msftcsa_retirementstate eq null or msftcsa_observedresponserevision eq null or (msftcsa_responserevision ne null and msftcsa_observedresponserevision ne msftcsa_responserevision) or (msftcsa_responserevision eq null and (msftcsa_submissionkey eq null or msftcsa_observedresponserevision ne msftcsa_submissionkey)))" :
          `msftcsa_retirementstate eq '${escapeLiteral(filters.retirementState)}' and msftcsa_observedresponserevision ne null and ${validRevision}`);
      }
      const result = await store.list(items, { filter: filter.join(" and "), page, orderBy: ["msftcsa_attestationitemid asc"] });
      const rows = result.rows.map(item), seen = new Set<string>();
      for (const row of rows) {
        if (row.campaignId !== id(campaignId) || row.isCurrent === history || seen.has(row.itemId) ||
          (filters.ownerId && row.ownerId !== id(filters.ownerId)) ||
          (filters.environmentId && row.environmentId !== filters.environmentId) ||
          (filters.resourceType && row.resourceType !== filters.resourceType) ||
          (filters.choice && row.choice !== (filters.choice === "pending" ? null : filters.choice))) {
          throw new Error("Dataverse repeated an assignment or returned rows outside the requested campaign scope. Refresh before continuing.");
        }
        seen.add(row.itemId);
      }
      return { rows, nextPage: result.nextPage };
    },
    async recordObservation(before: AttestationItemView, observation: Pick<RetirementObservation, "state" | "source" | "reason">) {
      const caller = await administrator();
      if (!before.isCurrent || before.choice !== "retire" || !before.responseKey || !before.responseRevision) throw new Error("Only a current Retire response can be checked.");
      const current = item(await store.get(items, id(before.itemId)));
      if (!current.isCurrent || current.choice !== "retire" || current.cycle !== before.cycle ||
        current.responseKey !== before.responseKey || current.responseRevision !== before.responseRevision) {
        throw new Error("The response changed before the check was saved. Refresh and check it again.");
      }
      const value = parseRetirementObservation({ ...observation, cycle: before.cycle, responseKey: before.responseKey,
        responseRevision: before.responseRevision, observedAt: new Date().toISOString(), actorId: caller.userId });
      await store.update(items, id(before.itemId), {
        msftcsa_retirementobservation: JSON.stringify(value),
        msftcsa_retirementstate: observation.state,
        msftcsa_observedresponserevision: before.responseRevision,
      });
      const saved = item(await store.get(items, before.itemId));
      const confirmed = currentRetirementObservation(saved);
      if (!confirmed || confirmed.state !== observation.state || confirmed.source !== observation.source ||
        confirmed.reason !== observation.reason || confirmed.cycle !== before.cycle ||
        confirmed.responseKey !== before.responseKey || confirmed.responseRevision !== before.responseRevision) {
        throw new Error("The response changed or Dataverse did not confirm the requested retirement observation. Refresh and check it again.");
      }
      return saved;
    },
    async deleteImpact(campaignId: string) {
      const rows = await track(campaignId);
      return { assignments: rows.length, current: rows.filter((row) => row.isCurrent).length,
        responses: rows.filter((row) => row.choice !== null).length,
        fingerprint: JSON.stringify(rows.map((row) => [row.itemId, row.cycle, row.isCurrent, row.responseKey, row.responseRevision, row.choice, row.submittedAt]).sort()) };
    },
    async deleteCampaign(campaignId: string, title: string, fingerprint: string) {
      await administrator();
      if (!store.delete) throw new Error("Campaign deletion is not supported by this host.");
      const parent = await store.get(campaigns, id(campaignId));
      if (parent.msftcsa_name !== title) throw new Error("Campaign identity changed. Refresh the deletion confirmation.");
      const rows = await track(campaignId);
      const current = JSON.stringify(rows.map((row) => [row.itemId, row.cycle, row.isCurrent, row.responseKey, row.responseRevision, row.choice, row.submittedAt]).sort());
      if (current !== fingerprint) throw new Error("Campaign assignments or responses changed. Refresh the impact counts and confirm again.");
      await store.delete(campaigns, campaignId);
      if (!(await deletionStatus(campaignId)).complete) throw new Error("Deletion is pending or could not be verified. Refresh to recheck; do not assume history has been removed.");
    },
    async mine(campaignId?: string) {
      const caller = await identity();
      const filter = `_ownerid_value eq ${id(caller.userId)} and msftcsa_responsibleobjectkey eq '${caller.objectId}'` +
        (campaignId ? ` and _msftcsa_campaign_value eq ${id(campaignId)}` : "");
      return (await all(items, filter)).map(item);
    },
    async create(value: CampaignSeed, progress?: (staged: number, total: number) => void, options?: { resumeOnly?: boolean }) {
      const seed = parseCampaignSeed(value);
      await checkSchema();
      await administrator();
      let campaignId = seed.requestId;
      const existing = await all(campaigns, `msftcsa_requestkey eq '${campaignId}'`);
      if (options?.resumeOnly && !existing.length) {
        throw new Error("The captured Preparing campaign no longer exists. No new campaign was created.");
      }
      const header: Row = {
        msftcsa_name: seed.title, msftcsa_instructions: seed.instructions, msftcsa_requestkey: campaignId,
        msftcsa_description: seed.description ?? null, msftcsa_targetdate: targetDateValue(seed.targetDate),
        msftcsa_tenantkey: seed.tenantId, msftcsa_sourcescope: JSON.stringify(seed.scope),
        msftcsa_querydefinition: seed.query ? JSON.stringify(seed.query) : null,
        msftcsa_querytext: seed.query?.kql ?? null, msftcsa_populationmode: firstOption,
        msftcsa_capturediso: seed.capturedAt, msftcsa_selectedsubset: seed.selection === "selected",
        msftcsa_expecteditems: seed.resources.length, msftcsa_schemaversion: 1,
      };
      if (existing.length) {
        if (existing.length !== 1 || Object.entries(header).some(([key, value]) => (existing[0][key] ?? null) !== value)) {
          throw new Error("This creation request already has a different campaign snapshot.");
        }
        campaignId = id(existing[0].msftcsa_attestationcampaignid);
        const current = phase(existing[0].msftcsa_phase);
        if (options?.resumeOnly && current !== "preparing") {
          throw new Error("Captured recovery requires the original campaign to remain Preparing. No assignments were changed.");
        }
        if (current === "active") {
          const original = (await track(campaignId)).filter((row) => row.cycle === 1);
          if (original.length !== seed.resources.length ||
            original.some((row) => !seed.resources.some((resource) => capturedResourceMatches(row, resource)))) {
            throw new Error("An existing assignment has a different resource snapshot.");
          }
          await activateAssignments(campaignId); return { campaignId, phase: current };
        }
        if (current !== "preparing") throw new Error("This campaign is no longer preparing and cannot accept assignments.");
      }
      const ownerUsers = new Map<string, string>();
      for (const ownerId of new Set(seed.resources.map((resource) => resource.ownerId))) {
        ownerUsers.set(ownerId, await responsibleUser(ownerId));
      }
      if (!existing.length) {
        await store.create(campaigns, { ...header, msftcsa_attestationcampaignid: campaignId,
          msftcsa_capturedon: seed.capturedAt, msftcsa_phase: firstOption });
      }
      const staged = await track(campaignId);
      if (staged.some((row) => row.cycle !== 1 || !row.isCurrent || row.choice !== null ||
        !seed.resources.some((resource) => row.resourceId === resource.id && row.resourceType === resource.type &&
          row.environmentId === resource.environmentId && row.ownerId === resource.ownerId))) {
        throw new Error("The preparing campaign contains assignments outside this creation request. Inspect it before retrying.");
      }
      let completed = 0, acknowledged = staged.length;
      for (const resource of seed.resources) {
        const previous = staged.find((row) => row.cycle === 1 && row.resourceId === resource.id &&
          row.resourceType === resource.type && row.environmentId === resource.environmentId && row.ownerId === resource.ownerId);
        if (previous && !capturedResourceMatches(previous, resource)) {
          throw new Error("An existing assignment has a different resource snapshot.");
        }
        if (!previous) {
          const owner = ownerUsers.get(resource.ownerId);
          if (!owner) throw new Error("The captured owner was not resolved before campaign staging.");
          const assignment = {
            msftcsa_attestationitemid: crypto.randomUUID(), "msftcsa_Campaign@odata.bind": `/${campaigns}(${campaignId})`,
            msftcsa_name: resource.name.slice(0, 200), msftcsa_resourceidentifier: resource.id,
            msftcsa_resourcetype: resource.type, msftcsa_resourcename: resource.name,
            msftcsa_resourcenavigation: resource.navigation ? JSON.stringify(resource.navigation) : null,
            msftcsa_environmentkey: resource.environmentId, msftcsa_environmentname: resource.environmentName,
            msftcsa_responsibleobjectkey: resource.ownerId, msftcsa_cycle: 1, msftcsa_iscurrent: true,
            msftcsa_assignmentkey: await assignmentKey(seed, resource),
            "ownerid@odata.bind": `/systemusers(${owner})`,
            msftcsa_campaigntitle: seed.title, msftcsa_campaigninstructions: seed.instructions,
            msftcsa_campaigntargetdate: targetDateValue(seed.targetDate),
            msftcsa_campaignphase: firstOption,
          };
          try { await store.create(items, assignment); }
          catch (error) {
            if (!ownerPrivilegeFailure(error)) throw error;
            throw new AttestationOwnerAccessError({
              campaignId, ownerObjectId: resource.ownerId, ownerUserId: owner, acknowledged, total: seed.resources.length,
            }, errorText(error));
          }
          acknowledged++;
        }
        progress?.(++completed, seed.resources.length);
      }
      const population = await track(campaignId);
      if (population.length !== seed.resources.length || population.some((row) => row.cycle !== 1 || !row.isCurrent || row.choice ||
        !seed.resources.some((resource) => capturedResourceMatches(row, resource)))) {
        throw new Error("Campaign assignments are incomplete. Retry the same creation request before activation.");
      }
      await store.update(campaigns, campaignId, { msftcsa_phase: firstOption + 1 });
      const saved = await store.get(campaigns, campaignId);
      if (phase(saved.msftcsa_phase) !== "active") throw new Error("Campaign activation was not confirmed.");
      await activateAssignments(campaignId);
      return { campaignId, phase: "active" as const };
    },
    async submit(value: AttestationSubmission) {
      const submission = parseAttestationSubmission(value), caller = await identity();
      const original = await store.get(items, submission.itemId), before = item(original);
      if (before.ownerId !== caller.objectId || original._ownerid_value !== caller.userId ||
        !before.isCurrent || before.cycle !== submission.cycle || before.campaignPhase !== "active") {
        throw new Error("Only your current assignments in an open campaign can be updated.");
      }
      const revision = crypto.randomUUID();
      await store.update(items, submission.itemId, responseChanges(submission, revision));
      const saved = item(await store.get(items, submission.itemId));
      if (!matchesSubmission(saved, submission, revision)) {
        throw new Error("Dataverse did not confirm the requested response. Refresh before editing.");
      }
      return saved;
    },
    async submitMany(entries: BulkReviewEntry[], options: {
      signal?: AbortSignal; onProgress?: (progress: BulkReviewProgress) => void;
    } = {}): Promise<BulkReviewResult> {
      if (!store.updateBatch) throw new Error("This host does not support native batched responses. No individual updates were sent.");
      const seen = new Set<string>();
      const requests = entries.map(({ before, submission }) => {
        const parsed = parseAttestationSubmission(submission);
        if (seen.has(parsed.itemId)) throw new Error("A review was selected more than once. Refresh the selection before submitting.");
        seen.add(parsed.itemId);
        if (before.itemId !== parsed.itemId || before.cycle !== parsed.cycle || !before.isCurrent || before.campaignPhase !== "active") {
          throw new Error("Only current reviews in active campaigns can be submitted in bulk.");
        }
        return { before, submission: parsed };
      });
      const result: BulkReviewResult = { saved: [], failed: [], notSent: [], warnings: [], cancelled: false };
      if (!requests.length) return result;
      const caller = await identity();
      const report = () => options.onProgress?.({
        processed: result.saved.length + result.failed.length + result.notSent.length,
        total: requests.length, saved: result.saved.length,
      });
      async function readRows(batch: typeof requests) {
        const ids = batch.map(({ submission }) => `msftcsa_attestationitemid eq ${submission.itemId}`).join(" or ");
        const rows = await all(items, `_ownerid_value eq ${id(caller.userId)} and msftcsa_responsibleobjectkey eq '${caller.objectId}' and (${ids})`);
        if (rows.some((row) => !batch.some(({ submission }) => submission.itemId === row.msftcsa_attestationitemid))) {
          throw new Error("Dataverse returned a review outside the selected scope.");
        }
        return new Map(rows.map((row) => [id(row.msftcsa_attestationitemid), { raw: row, view: item(row) }]));
      }
      report();
      for (let offset = 0; offset < requests.length; offset += ATTESTATION_BATCH_SIZE) {
        if (options.signal?.aborted) {
          result.cancelled = true; result.notSent.push(...requests.slice(offset).map(({ submission }) => submission.itemId)); break;
        }
        const batch = requests.slice(offset, offset + ATTESTATION_BATCH_SIZE);
        let fresh: Awaited<ReturnType<typeof readRows>>;
        try { fresh = await readRows(batch); }
        catch (error) {
          result.failed.push(...batch.map(({ submission }) => ({ itemId: submission.itemId, error: errorText(error) })));
          result.notSent.push(...requests.slice(offset + batch.length).map(({ submission }) => submission.itemId)); break;
        }
        const updates: AttestationBatchUpdate[] = [], candidates: typeof requests = [];
        for (const entry of batch) {
          const current = fresh.get(entry.submission.itemId), row = current?.view;
          if (row && current.raw._ownerid_value === caller.userId && row.ownerId === caller.objectId &&
            matchesSubmission(row, entry.submission, entry.submission.requestId)) {
            result.saved.push(row); continue;
          }
          const before = entry.before;
          if (!row || current?.raw._ownerid_value !== caller.userId || row.ownerId !== caller.objectId ||
            !row.isCurrent || row.campaignPhase !== "active" || row.campaignId !== before.campaignId ||
            row.resourceId !== before.resourceId || row.resourceType !== before.resourceType ||
            row.environmentId !== before.environmentId ||
            row.cycle !== before.cycle || row.choice !== before.choice || row.comment !== before.comment ||
            (row.responseKey ?? null) !== (before.responseKey ?? null) ||
            (row.responseRevision ?? null) !== (before.responseRevision ?? null)) {
            result.failed.push({ itemId: entry.submission.itemId, error: "This review changed or is no longer available for your response. Refresh it before trying again." });
            continue;
          }
          const etag = current.raw["@odata.etag"];
          if (typeof etag !== "string" || !/^W\/"\d+"$/.test(etag)) {
            result.failed.push({ itemId: row.itemId, error: "Dataverse did not return a usable row version. No update was sent for this review." });
            continue;
          }
          updates.push({ id: row.itemId, etag, changes: responseChanges(entry.submission, entry.submission.requestId) });
          candidates.push(entry);
        }
        if (options.signal?.aborted) {
          result.cancelled = true;
          result.notSent.push(...candidates.map(({ submission }) => submission.itemId),
            ...requests.slice(offset + batch.length).map(({ submission }) => submission.itemId)); break;
        }
        if (!updates.length) { report(); continue; }
        let transportError = "";
        try { await store.updateBatch(items, updates); }
        catch (error) { transportError = errorText(error); }
        try {
          const confirmed = await readRows(candidates);
          for (const { submission } of candidates) {
            const saved = confirmed.get(submission.itemId);
            if (saved && saved.raw._ownerid_value === caller.userId && saved.view.ownerId === caller.objectId &&
              matchesSubmission(saved.view, submission, submission.requestId)) result.saved.push(saved.view);
            else result.failed.push({ itemId: submission.itemId,
              error: transportError || "Dataverse did not confirm this saved response. Refresh before retrying." });
          }
          if (transportError && candidates.some(({ submission }) => result.saved.some((row) => row.itemId === submission.itemId))) {
            result.warnings.push("A batch response was inconclusive; only responses confirmed by readback are shown as saved.");
          }
        } catch (error) {
          result.failed.push(...candidates.map(({ submission }) => ({ itemId: submission.itemId,
            error: `${transportError || "The batch request may have been accepted."} Could not verify its saved responses: ${errorText(error)} Retry the same attempt to recheck.` })));
        }
        report();
      }
      report();
      return result;
    },
    async close(campaignId: string) {
      await administrator();
      const rows = await track(campaignId);
      for (const row of rows) {
        await store.update(items, row.itemId, { msftcsa_campaignphase: firstOption + 2 });
      }
      await store.update(campaigns, id(campaignId), { msftcsa_phase: firstOption + 2 });
      if (phase((await store.get(campaigns, campaignId)).msftcsa_phase) !== "closed") throw new Error("Campaign closure was not confirmed.");
      if ((await track(campaignId)).some((row) => row.campaignPhase !== "closed")) throw new Error("Campaign closed but some assignment context was not updated. Retry closure to finish it.");
      return { campaignId, phase: "closed" as const };
    },
    async reopen(itemId: string) {
      await administrator();
      const original = await store.get(items, id(itemId)), before = item(original);
      const parent = await store.get(campaigns, before.campaignId);
      if (phase(parent.msftcsa_phase) !== "active" || !before.choice) throw new Error("Only an answered assignment in an active campaign can be reopened.");
      const rows = await track(before.campaignId), cycle = before.cycle + 1;
      const next = rows.find((row) => row.cycle === cycle && row.resourceId === before.resourceId &&
        row.resourceType === before.resourceType && row.environmentId === before.environmentId && row.ownerId === before.ownerId);
      if (next) {
        if (((await store.get(items, next.itemId)).msftcsa_resourcenavigation ?? null) !== (original.msftcsa_resourcenavigation ?? null)) {
          throw new Error("The successor cycle has different resource navigation metadata. Inspect it before retrying.");
        }
        if (before.isCurrent) {
          await store.update(items, before.itemId, { msftcsa_iscurrent: false });
          if (item(await store.get(items, before.itemId)).isCurrent) throw new Error("The new cycle exists but the previous cycle was not archived. Retry reopening the same original item.");
        }
        return { itemId: next.itemId, cycle };
      }
      if (!before.isCurrent) throw new Error("This historical cycle cannot be reopened again.");
      const nextId = crypto.randomUUID();
      const snapshot: Row = {};
      for (const column of ["msftcsa_name", "msftcsa_resourceidentifier", "msftcsa_resourcetype", "msftcsa_resourcename",
        "msftcsa_resourcenavigation",
        "msftcsa_environmentkey", "msftcsa_environmentname", "msftcsa_responsibleobjectkey", "msftcsa_assignmentkey",
        "msftcsa_campaigntitle", "msftcsa_campaigninstructions", "msftcsa_campaignphase"]) snapshot[column] = original[column];
      snapshot.msftcsa_campaigntargetdate = targetDateValue(targetDate(parent.msftcsa_targetdate));
      snapshot["ownerid@odata.bind"] = `/systemusers(${id(original._ownerid_value)})`;
      await store.create(items, { ...snapshot, msftcsa_attestationitemid: nextId, msftcsa_cycle: cycle,
        msftcsa_iscurrent: true, "msftcsa_Campaign@odata.bind": `/${campaigns}(${before.campaignId})` });
      const savedRow = await store.get(items, nextId), saved = item(savedRow);
      if (saved.cycle !== cycle || !saved.isCurrent || saved.choice !== null ||
        (savedRow.msftcsa_resourcenavigation ?? null) !== (original.msftcsa_resourcenavigation ?? null)) {
        throw new Error("The new response cycle was not confirmed.");
      }
      await store.update(items, before.itemId, { msftcsa_iscurrent: false });
      if (item(await store.get(items, before.itemId)).isCurrent) throw new Error("The new cycle exists but the previous cycle was not archived. Refresh and retry the same reopen action.");
      return { itemId: nextId, cycle };
    },
  };
}
