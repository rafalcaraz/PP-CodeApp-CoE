export type ConfigurationKind = "query" | "maker-research-query" | "dashboard" | "table-view" | "favorite";
export interface ConfigurationScope { tenantId: string; userId: string }
export interface ConfigurationRecord {
  id: string;
  name: string;
  kind: string;
  key: string;
  tenantId: string;
  payload: string;
  schemaVersion: number;
}
export interface ConfigurationTransport {
  /** Drain all pages. Tenant filtering is organization, never authorization. */
  list(tenantId: string): Promise<ConfigurationRecord[]>;
  get(id: string): Promise<ConfigurationRecord | null>;
  create(record: ConfigurationRecord): Promise<void>;
  scope(): Promise<ConfigurationScope>;
}
interface Envelope {
  subject: string;
  revision: number;
  previous: string | null;
  deleted: boolean;
  value: unknown;
}
export interface Configuration {
  record: ConfigurationRecord;
  envelope?: Envelope;
  error?: string;
}
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function createConfigurationStore(transport: ConfigurationTransport) {
  async function scope(): Promise<ConfigurationScope> {
    const identity = await transport.scope();
    if (!guid.test(identity.tenantId) || !guid.test(identity.userId)) throw new Error("Authenticated host tenant and user are required for saved configurations.");
    return { tenantId: identity.tenantId.toLowerCase(), userId: identity.userId.toLowerCase() };
  }
  async function idFor(text: string): Promise<string> {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    const hex = Array.from(new Uint8Array(bytes)).slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  function decode(record: ConfigurationRecord): Configuration {
    try {
      if (record.schemaVersion !== 1) throw new Error("Unsupported configuration schema version");
      const e: unknown = JSON.parse(record.payload);
      if (!e || typeof e !== "object") throw new Error("Malformed configuration");
      const v = e as Envelope;
      if (!guid.test(v.subject) || !Number.isSafeInteger(v.revision) || v.revision < 0 ||
        !(v.previous === null || (typeof v.previous === "string" && guid.test(v.previous))) ||
        (v.revision === 0) !== (v.previous === null) || v.previous === record.id ||
        typeof v.deleted !== "boolean" || !("value" in v)) throw new Error("Malformed configuration revision");
      return { record, envelope: v };
    } catch (error) {
      return { record, error: error instanceof Error ? error.message : String(error) };
    }
  }
  async function list(includeDeleted = false): Promise<Configuration[]> {
    const identity = await scope();
    const all = (await transport.list(identity.tenantId))
      .filter((r) => r.tenantId.toLowerCase() === identity.tenantId).map(decode);
    // Only validated, same-identity successors can hide a predecessor.
    const byId = new Map(all.map((c) => [c.record.id, c]));
    const superseded = new Set(all.flatMap((c) => {
      const e = c.envelope;
      const previous = e?.previous ? byId.get(e.previous) : undefined;
      return previous?.envelope && e && previous.record.kind === c.record.kind && previous.record.key === c.record.key &&
        previous.envelope.subject === e.subject && previous.envelope.revision + 1 === e.revision ? [previous.record.id] : [];
    }));
    return all.filter((c) => !superseded.has(c.record.id) && (includeDeleted || !c.envelope?.deleted));
  }
  async function find(kind: ConfigurationKind, key: string): Promise<Configuration | undefined> {
    const identity = await scope();
    const matches = (await list(true)).filter((r) => r.record.kind === kind && r.record.key === key && r.envelope?.subject === identity.userId);
    if (matches.length > 1) throw new Error("Conflicting configuration revisions. Review Configuration before editing.");
    return matches[0];
  }
  async function save(kind: ConfigurationKind, key: string, name: string, value: unknown, previous?: Configuration, deleted = false): Promise<Configuration> {
    const identity = await scope();
    if (previous && (!previous.envelope || previous.error)) throw new Error("Unsupported configurations cannot be overwritten.");
    if (previous && (previous.envelope!.subject !== identity.userId || previous.record.tenantId.toLowerCase() !== identity.tenantId ||
      previous.record.kind !== kind || previous.record.key !== key)) throw new Error("This configuration belongs to a different scope. Save a new copy instead.");
    if (!key || key.length > 200 || !name.trim() || name.length > 200) throw new Error("Configuration name and key must be at most 200 characters.");
    const envelope: Envelope = { subject: identity.userId, revision: previous ? previous.envelope!.revision + 1 : 0, previous: previous?.record.id ?? null, deleted, value };
    const payload = JSON.stringify(envelope);
    if (new TextEncoder().encode(payload).length > 1_048_576) throw new Error("Configuration exceeds the 1 MB payload limit.");
    // The SDK exposes no conditional update. Immutable revisions with a
    // deterministic PK turn simultaneous writes into atomic create conflicts.
    const id = await idFor(JSON.stringify([identity.tenantId, identity.userId, kind, key, envelope.previous]));
    const record: ConfigurationRecord = { id, kind, key, name: name.trim(), tenantId: identity.tenantId, schemaVersion: 1, payload };
    if (decode(record).error) throw new Error("Configuration payload must be JSON serializable.");
    try { await transport.create(record); }
    catch (error) {
      const committed = await transport.get(id).catch(() => null);
      if (!committed || committed.payload !== payload) throw new Error(`Not saved: another session may have changed this configuration. Keep your draft and reload before retrying. ${error instanceof Error ? error.message : String(error)}`);
    }
    const verified = await transport.get(id);
    if (!verified || verified.id !== id || verified.kind !== kind || verified.key !== key || verified.schemaVersion !== 1 ||
      verified.payload !== payload || verified.tenantId.toLowerCase() !== identity.tenantId) throw new Error("Save could not be verified. Keep your draft and reload.");
    return decode(verified);
  }
  async function remove(previous: Configuration): Promise<void> {
    await save(previous.record.kind as ConfigurationKind, previous.record.key, previous.record.name, null, previous, true);
  }
  return { scope, list, find, save, remove };
}
export type ConfigurationStore = ReturnType<typeof createConfigurationStore>;
