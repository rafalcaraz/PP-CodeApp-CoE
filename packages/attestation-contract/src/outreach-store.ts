import type { AttestationIdentity, AttestationItemView } from "./index.ts";
import type { AttestationRows } from "./crud.ts";
import type { OutreachContact, OutreachState, PreparedOutreach, OutreachTemplate, ManualOutreachRecord } from "./outreach.ts";
import { outreachId, outreachEmail, outreachAssignmentFingerprint, parseOutreachTemplate, parseManualOutreach,
  parsePreparedOutreach, boundedOutreachJson, OUTREACH_STATE_LIMIT, OUTREACH_TEMPLATE_LIMIT,
  OUTREACH_RECIPIENT_LIMIT, outreachEtag } from "./outreach.ts";

type Row = Record<string, unknown>;
const campaigns = "msftcsa_attestationcampaigns";
const fields = ["msftcsa_emailtemplate", "msftcsa_manualoutreach"];
const phases = ["preparing", "active", "closed", "failed"] as const;
export function createOutreachClient(store: AttestationRows, dependencies: {
  administrator(): Promise<AttestationIdentity>;
  currentItems(campaignId: string): Promise<AttestationItemView[]>;
  users(objectId: string): Promise<Row[]>;
}) {
  async function checkOutreachSchema() {
    await dependencies.administrator();
    try { await store.list(campaigns, { select: ["msftcsa_attestationcampaignid", ...fields], top: 1 }); }
    catch {
      throw new Error("Maker outreach requires the matching additive Campaign schema (msftcsa_emailtemplate and msftcsa_manualoutreach). Upgrade the backend and check administrator read permissions.");
    }
  }
  async function read(campaignId: string): Promise<OutreachState> {
    const row = await store.get(campaigns, outreachId(campaignId));
    if (outreachId(row.msftcsa_attestationcampaignid) !== campaignId) throw new Error("Dataverse returned a different campaign.");
    const phase = typeof row.msftcsa_phase === "number" ? phases[row.msftcsa_phase - 937670000] : undefined;
    if (!phase) throw new Error("Unsupported outreach campaign phase.");
    const template = row.msftcsa_emailtemplate == null ? null : parseOutreachTemplate(row.msftcsa_emailtemplate);
    const records = parseManualOutreach(row.msftcsa_manualoutreach);
    const items = await dependencies.currentItems(campaignId);
    if (items.some((item) => item.campaignId !== campaignId || !item.isCurrent)) throw new Error("Incomplete or out-of-scope outreach assignments.");
    const grouped = new Map<string, AttestationItemView[]>();
    for (const item of items) {
      const ownerId = outreachId(item.ownerId);
      grouped.set(ownerId, [...grouped.get(ownerId) ?? [], item]);
    }
    if (grouped.size > OUTREACH_RECIPIENT_LIMIT) throw new Error("Campaign exceeds the bounded manual outreach capacity.");
    const contacts: OutreachContact[] = [];
    for (const [objectId, owned] of grouped) {
      const contact: OutreachContact = { objectId, displayName: objectId, email: null, status: "excluded", reason: null,
        currentCount: owned.length, pendingCount: owned.filter((item) => item.choice === null).length,
        fingerprint: await outreachAssignmentFingerprint(owned) };
      try {
        const users = await dependencies.users(objectId);
        const user = users[0];
        if (users.length !== 1 || outreachId(user.azureactivedirectoryobjectid) !== objectId) {
          contact.reason = "The captured maker does not resolve to exactly one Dataverse user.";
        } else {
          outreachId(user.systemuserid);
          if (typeof user.fullname === "string" && user.fullname.trim()) contact.displayName = user.fullname.slice(0, 300);
          contact.email = outreachEmail(user.internalemailaddress);
          if (user.isdisabled !== false || user.applicationid || (user.accessmode !== 0 && user.accessmode !== 1)) {
            contact.reason = "The Dataverse user is disabled or noninteractive.";
          } else {
            contact.status = "ready";
          }
        }
      } catch {
        contact.reason = "Dataverse work email is missing, invalid, or user lookup is unavailable. Check user-read access; no UPN fallback is used.";
      }
      if (phase === "active" && owned.some((item) => item.campaignPhase !== "active")) {
        contact.status = "excluded"; contact.reason = "Campaign assignment activation is incomplete. Reload before preparing outreach.";
      }
      contacts.push(contact);
    }
    const addresses = new Map<string, OutreachContact[]>();
    for (const contact of contacts) {
      if (contact.email) addresses.set(contact.email, [...addresses.get(contact.email) ?? [], contact]);
    }
    for (const matches of addresses.values()) if (matches.length > 1) for (const contact of matches) {
      contact.status = "excluded"; contact.reason = "Multiple captured maker identities share this Dataverse work email.";
    }
    return { campaignId, phase, etag: outreachEtag(row["@odata.etag"]), template, records, contacts, items };
  }
  async function loadOutreach(campaignId: string) {
    await checkOutreachSchema();
    return read(outreachId(campaignId));
  }
  function writable(state: OutreachState, expectedEtag: string) {
    if (state.phase !== "active") throw new Error("Only an active campaign can change maker outreach.");
    if (state.etag !== outreachEtag(expectedEtag)) throw new Error("Campaign changed. Reload and explicitly reconcile before saving outreach.");
    if (!store.updateConditional) throw new Error("This host cannot preserve conditional Campaign ETags. Outreach writes are unavailable.");
  }
  async function write(state: OutreachState, changes: Row, verify: (state: OutreachState) => boolean): Promise<OutreachState> {
    // Never rebase a shared JSON mutation. An uncertain retry uses the original ETag and identical payload.
    let failure: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await store.updateConditional!(campaigns, state.campaignId, changes, state.etag); }
      catch (error) { failure = error; }
      const saved = await read(state.campaignId);
      if (verify(saved)) return saved;
      if (saved.etag !== state.etag) throw new Error("Campaign changed or outreach write was not verified. Reload and reconcile; no concurrent administrator state was overwritten.");
      if (attempt === 1) break;
    }
    throw new Error(`Outreach save was not confirmed. Reload before retrying the same operation.${failure instanceof Error ? ` ${failure.message}` : ""}`);
  }
  return {
    checkOutreachSchema, loadOutreach,
    async saveOutreachTemplate(campaignId: string, value: OutreachTemplate, expectedEtag: string) {
      const template = parseOutreachTemplate(value);
      const state = await loadOutreach(campaignId);
      if (state.phase !== "active") throw new Error("Only an active campaign can change maker outreach.");
      const body = boundedOutreachJson(template, OUTREACH_TEMPLATE_LIMIT);
      if (state.template?.revision === template.revision) {
        if (JSON.stringify(state.template) === body) return state;
        throw new Error("Template content changed without a new revision. Prepare a new template revision before saving.");
      }
      writable(state, expectedEtag);
      return write(state, { msftcsa_emailtemplate: body }, (saved) => JSON.stringify(saved.template) === body);
    },
    async markOutreach(input: PreparedOutreach, expectedEtag: string) {
      const prepared = parsePreparedOutreach(input);
      const caller = await dependencies.administrator();
      const state = await loadOutreach(prepared.campaignId);
      if (state.phase !== "active" || state.template?.revision !== prepared.templateRevision) {
        throw new Error("Campaign or template changed. Prepare outreach again.");
      }
      function currentRecipient(state: OutreachState, recipient: PreparedOutreach["recipients"][number]) {
        const contact = state.contacts.find((row) => row.objectId === recipient.objectId);
        return contact?.status === "ready" && contact.email === recipient.email && contact.fingerprint === recipient.fingerprint &&
          !state.items.some((item) => item.ownerId === recipient.objectId && item.campaignPhase !== "active");
      }
      for (const recipient of prepared.recipients) {
        if (!currentRecipient(state, recipient)) {
          throw new Error("A recipient address or current assignment cycle changed. Reload and prepare outreach again.");
        }
      }
      const sameOperation = Object.values(state.records).filter((record) => record.operationId === prepared.operationId);
      const matches = (record: ManualOutreachRecord | undefined, recipient: PreparedOutreach["recipients"][number]) =>
        record?.operationId === prepared.operationId && record.objectId === recipient.objectId &&
        record.email === recipient.email && record.fingerprint === recipient.fingerprint &&
        record.templateRevision === prepared.templateRevision && record.mode === prepared.mode && record.actorId === caller.userId;
      if (sameOperation.length) {
        if (sameOperation.length === prepared.recipients.length &&
          prepared.recipients.every((recipient) => matches(state.records[recipient.objectId], recipient))) return state;
        throw new Error("This operation ID already has a different or partially superseded recipient snapshot. Reconcile before preparing a new operation.");
      }
      writable(state, expectedEtag);
      const records = { ...state.records }, recordedAt = new Date().toISOString();
      for (const recipient of prepared.recipients) records[recipient.objectId] = {
        ...recipient, recordedAt, actorId: caller.userId, operationId: prepared.operationId,
        templateRevision: prepared.templateRevision, mode: prepared.mode,
      };
      const canonical = parseManualOutreach({ schemaVersion: 1, records });
      const body = boundedOutreachJson({ schemaVersion: 1, records: canonical }, OUTREACH_STATE_LIMIT);
      return write(state, { msftcsa_manualoutreach: body },
        (saved) => saved.phase === "active" && saved.template?.revision === prepared.templateRevision &&
          JSON.stringify(saved.records) === JSON.stringify(canonical) &&
          prepared.recipients.every((recipient) => matches(saved.records[recipient.objectId], recipient) && currentRecipient(saved, recipient)));
    },
    async clearOutreach(campaignId: string, objectIds: string[], expectedEtag: string) {
      if (!objectIds.length || objectIds.length > OUTREACH_RECIPIENT_LIMIT) throw new Error("Choose an exact, bounded mark subset.");
      const ids = objectIds.map(outreachId);
      if (new Set(ids).size !== ids.length) throw new Error("Duplicate mark identities.");
      const state = await loadOutreach(campaignId);
      writable(state, expectedEtag);
      const records = { ...state.records };
      for (const objectId of ids) {
        if (!records[objectId]) throw new Error("A selected sent mark no longer exists. Reload before clearing.");
        delete records[objectId];
      }
      const body = boundedOutreachJson({ schemaVersion: 1, records }, OUTREACH_STATE_LIMIT);
      return write(state, { msftcsa_manualoutreach: body }, (saved) => JSON.stringify(saved.records) === JSON.stringify(records));
    },
  };
}
