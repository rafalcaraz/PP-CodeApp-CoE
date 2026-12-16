import type { AttestationItemView, AttestationPhase } from "./index.ts";
import { outreachId, outreachObject, outreachText, boundedOutreachJson, parseOutreachTemplate,
  OUTREACH_STATE_LIMIT, OUTREACH_RECIPIENT_LIMIT } from "./outreach-content.ts";
export * from "./outreach-content.ts";
export type OutreachMode = "bcc" | "individual";
export interface OutreachContact {
  objectId: string; displayName: string; email: string | null; status: "ready" | "excluded"; reason: string | null;
  currentCount: number; pendingCount: number; fingerprint: string;
}
export interface ManualOutreachRecord {
  objectId: string; email: string; mode: OutreachMode; recordedAt: string; actorId: string; operationId: string;
  templateRevision: string; fingerprint: string;
}
export interface OutreachState {
  campaignId: string; phase: AttestationPhase; etag: string;
  template: import("./outreach-content.ts").OutreachTemplate | null;
  records: Record<string, ManualOutreachRecord>; contacts: OutreachContact[]; items: AttestationItemView[];
}
export interface PreparedOutreach {
  campaignId: string; operationId: string; mode: OutreachMode; templateRevision: string;
  recipients: { objectId: string; email: string; fingerprint: string }[];
}
export function outreachEtag(value: unknown): string {
  if (typeof value !== "string" || !/^(?:W\/)?"[0-9]+"$/.test(value)) {
    throw new Error("Dataverse did not return a usable row ETag. Conditional outreach saves are unavailable.");
  }
  return value;
}
export function outreachEmail(value: unknown): string {
  const email = outreachText(value, 254).trim().toLowerCase();
  if (!/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)) {
    throw new Error("A valid Dataverse work email address is required.");
  }
  return email;
}
function fingerprint(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Invalid assignment fingerprint.");
  return value;
}
function mode(value: unknown): OutreachMode {
  if (value !== "bcc" && value !== "individual") throw new Error("Invalid outreach mode.");
  return value;
}
export function parseManualOutreach(value: unknown): Record<string, ManualOutreachRecord> {
  if (value == null) return {};
  if (typeof value === "string") {
    if (value.length > OUTREACH_STATE_LIMIT) throw new Error("Outreach state storage limit exceeded.");
    try { value = JSON.parse(value); } catch { throw new Error("Stored manual outreach state is invalid JSON."); }
  }
  const state = outreachObject(value, ["schemaVersion", "records"]);
  if (state.schemaVersion !== 1) throw new Error("Unsupported manual outreach version.");
  if (!state.records || typeof state.records !== "object" || Array.isArray(state.records)) throw new Error("Invalid manual outreach records.");
  const entries = Object.entries(state.records);
  if (entries.length > OUTREACH_RECIPIENT_LIMIT) throw new Error("Too many manual outreach records.");
  const result: Record<string, ManualOutreachRecord> = {};
  for (const [key, value] of entries) {
    const row = outreachObject(value, ["objectId", "email", "mode", "recordedAt", "actorId", "operationId", "templateRevision", "fingerprint"]);
    const objectId = outreachId(row.objectId);
    if (key !== objectId) throw new Error("Manual outreach record identity mismatch.");
    const recordedAt = outreachText(row.recordedAt, 24);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(recordedAt) ||
      !Number.isFinite(Date.parse(recordedAt)) || new Date(recordedAt).toISOString() !== recordedAt) throw new Error("Invalid manual outreach date.");
    result[key] = { objectId, email: outreachEmail(row.email), mode: mode(row.mode), recordedAt,
      actorId: outreachId(row.actorId), operationId: outreachId(row.operationId),
      templateRevision: outreachId(row.templateRevision), fingerprint: fingerprint(row.fingerprint) };
  }
  boundedOutreachJson({ schemaVersion: 1, records: result }, OUTREACH_STATE_LIMIT);
  return result;
}
export function parsePreparedOutreach(value: unknown): PreparedOutreach {
  const row = outreachObject(value, ["campaignId", "operationId", "mode", "templateRevision", "recipients"]);
  if (!Array.isArray(row.recipients) || !row.recipients.length || row.recipients.length > OUTREACH_RECIPIENT_LIMIT) {
    throw new Error("Choose an exact, bounded recipient subset.");
  }
  const ids = new Set<string>(), emails = new Set<string>();
  const recipients = row.recipients.map((value) => {
    const recipient = outreachObject(value, ["objectId", "email", "fingerprint"]);
    const objectId = outreachId(recipient.objectId), email = outreachEmail(recipient.email);
    if (ids.has(objectId) || emails.has(email)) throw new Error("Duplicate outreach recipients.");
    ids.add(objectId); emails.add(email);
    return { objectId, email, fingerprint: fingerprint(recipient.fingerprint) };
  });
  const result = { campaignId: outreachId(row.campaignId), operationId: outreachId(row.operationId),
    mode: mode(row.mode), templateRevision: outreachId(row.templateRevision), recipients };
  if (result.mode === "individual" && recipients.length !== 1) throw new Error("An individual draft must have exactly one recipient.");
  return result;
}
export function prepareOutreach(state: OutreachState, objectIds: string[], mode: OutreachMode,
  operationId = crypto.randomUUID()): PreparedOutreach {
  if (state.phase !== "active" || !state.template) throw new Error("Save a template for an active campaign before preparing outreach.");
  const template = parseOutreachTemplate(state.template);
  const prepared = parsePreparedOutreach({
    campaignId: state.campaignId, operationId, mode, templateRevision: template.revision,
    recipients: objectIds.map((objectId) => {
      const contact = state.contacts.find((row) => row.objectId === outreachId(objectId));
      if (!contact || contact.status !== "ready" || !contact.email) throw new Error("A selected maker is not a ready recipient.");
      return { objectId: contact.objectId, email: contact.email, fingerprint: contact.fingerprint };
    }),
  });
  prepared.recipients.forEach(Object.freeze);
  Object.freeze(prepared.recipients);
  return Object.freeze(prepared);
}
export function outreachContactStatus(contact: OutreachContact, record?: ManualOutreachRecord):
  "not-marked" | "marked" | "changed" {
  if (!record) return "not-marked";
  return contact.status === "ready" && record.objectId === contact.objectId &&
    record.email === contact.email && record.fingerprint === contact.fingerprint ? "marked" : "changed";
}
export async function outreachAssignmentFingerprint(items: AttestationItemView[]): Promise<string> {
  const input = items.map((row) => [row.itemId, row.cycle, row.ownerId, row.resourceId, row.resourceType,
    row.resourceName, row.environmentId, row.environmentName, row.navigation ?? null, row.navigationIssue ?? null])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
