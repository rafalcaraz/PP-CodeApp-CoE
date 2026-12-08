import {
  parseAttestationCampaigns, parseAttestationIdentity, parseAttestationItem,
  parseAttestationSubmission, parseCampaignSeed,
} from "./index.ts";
import type { AttestationSubmission, CampaignSeed } from "./index.ts";

type Row = Record<string, unknown>;
export interface AttestationRows {
  list(table: string, options: { filter?: string; expand?: string[]; page?: string }): Promise<{ rows: Row[]; nextPage?: string }>;
  get(table: string, id: string): Promise<Row>;
  create(table: string, row: Row): Promise<void>;
  update(table: string, id: string, changes: Row): Promise<void>;
}
const campaigns = "msftcsa_attestationcampaigns", items = "msftcsa_attestationitems";
const phases = ["preparing", "active", "closed", "failed"] as const;
const decisions = ["keep", "retire", "not-mine"] as const;
const firstOption = 937670000;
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
  return parseAttestationItem({
    itemId: row.msftcsa_attestationitemid, campaignId: row._msftcsa_campaign_value,
    campaignTitle: row.msftcsa_campaigntitle, instructions: row.msftcsa_campaigninstructions ?? "",
    campaignPhase: phase(row.msftcsa_campaignphase), resourceId: row.msftcsa_resourceidentifier,
    resourceName: row.msftcsa_resourcename, resourceType: row.msftcsa_resourcetype,
    environmentId: row.msftcsa_environmentkey, environmentName: row.msftcsa_environmentname,
    ownerId: row.msftcsa_responsibleobjectkey, cycle: row.msftcsa_cycle,
    isCurrent: row.msftcsa_iscurrent, choice, comment: row.msftcsa_comment ?? "",
    submittedAt: row.msftcsa_submittedon ?? null, submittedBy: row._msftcsa_submittedby_value ?? null,
  });
}
function records(value: unknown): Row[] {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("Dataverse did not return the requested security-role information.");
  }
  return value;
}

export function createAttestationRowsClient(store: AttestationRows) {
  async function all(table: string, filter?: string, expand?: string[]) {
    const rows: Row[] = [], pages = new Set<string>();
    const seen = new Set<string>();
    const key = table === campaigns ? "msftcsa_attestationcampaignid" : table === items ? "msftcsa_attestationitemid" :
      table === "teams" ? "teamid" : "systemuserid";
    let page: string | undefined;
    do {
      const result = await store.list(table, { filter, expand, page });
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
  async function campaignList() {
    const rows = await all(campaigns);
    if (rows.some((row) => row.msftcsa_populationmode !== firstOption && row.msftcsa_populationmode !== firstOption + 1)) {
      throw new Error("Dataverse returned an unsupported population mode.");
    }
    return parseAttestationCampaigns({ campaigns: rows.map((row) => ({
      campaignId: row.msftcsa_attestationcampaignid, title: row.msftcsa_name,
      phase: phase(row.msftcsa_phase), expectedItems: row.msftcsa_expecteditems ?? null,
      capturedAt: row.msftcsa_capturediso ?? row.msftcsa_capturedon ?? null,
      populationMode: row.msftcsa_populationmode === firstOption ? "app-snapshot" : "query-request",
      scopeJson: row.msftcsa_sourcescope, queryText: row.msftcsa_querytext ?? "", createdAt: row.createdon,
    })), nextPage: null }).campaigns;
  }
  return {
    identity,
    campaigns: campaignList,
    track,
    async mine(campaignId?: string) {
      const caller = await identity();
      const filter = `_ownerid_value eq ${id(caller.userId)} and msftcsa_responsibleobjectkey eq '${caller.objectId}'` +
        (campaignId ? ` and _msftcsa_campaign_value eq ${id(campaignId)}` : "");
      return (await all(items, filter)).map(item);
    },
    async create(value: CampaignSeed, progress?: (staged: number, total: number) => void) {
      const seed = parseCampaignSeed(value);
      let campaignId = seed.requestId;
      const existing = await all(campaigns, `msftcsa_requestkey eq '${campaignId}'`);
      const header: Row = {
        msftcsa_name: seed.title, msftcsa_instructions: seed.instructions, msftcsa_requestkey: campaignId,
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
        if (current === "active") return { campaignId, phase: current };
        if (current !== "preparing") throw new Error("This campaign is no longer preparing and cannot accept assignments.");
      } else {
        await store.create(campaigns, { ...header, msftcsa_attestationcampaignid: campaignId,
          msftcsa_capturedon: seed.capturedAt, msftcsa_phase: firstOption });
      }
      const staged = await track(campaignId);
      let completed = 0;
      for (const resource of seed.resources) {
        const previous = staged.find((row) => row.cycle === 1 && row.resourceId === resource.id &&
          row.resourceType === resource.type && row.environmentId === resource.environmentId && row.ownerId === resource.ownerId);
        if (previous && (previous.resourceName !== resource.name || previous.environmentName !== resource.environmentName)) {
          throw new Error("An existing assignment has a different resource snapshot.");
        }
        if (!previous) {
          await store.create(items, {
            msftcsa_attestationitemid: crypto.randomUUID(), "msftcsa_Campaign@odata.bind": `/${campaigns}(${campaignId})`,
            msftcsa_name: resource.name.slice(0, 200), msftcsa_resourceidentifier: resource.id,
            msftcsa_resourcetype: resource.type, msftcsa_resourcename: resource.name,
            msftcsa_environmentkey: resource.environmentId, msftcsa_environmentname: resource.environmentName,
            msftcsa_responsibleobjectkey: resource.ownerId, msftcsa_cycle: 1, msftcsa_iscurrent: true,
          });
        }
        progress?.(++completed, seed.resources.length);
      }
      await store.update(campaigns, campaignId, { msftcsa_phase: firstOption + 1 });
      const saved = await store.get(campaigns, campaignId);
      if (phase(saved.msftcsa_phase) !== "active") throw new Error("Campaign activation was not confirmed.");
      return { campaignId, phase: "active" as const };
    },
    async submit(value: AttestationSubmission) {
      const submission = parseAttestationSubmission(value), caller = await identity();
      const before = item(await store.get(items, submission.itemId));
      if (before.ownerId !== caller.objectId || !before.isCurrent || before.cycle !== submission.cycle || before.campaignPhase !== "active") {
        throw new Error("Only your current assignments in an open campaign can be updated.");
      }
      await store.update(items, submission.itemId, {
        msftcsa_decision: firstOption + decisions.indexOf(submission.choice),
        msftcsa_comment: submission.comment, msftcsa_submissionkey: submission.requestId,
      });
      const saved = item(await store.get(items, submission.itemId));
      if (saved.choice !== submission.choice || saved.comment !== submission.comment || !saved.submittedAt) {
        throw new Error("Dataverse did not confirm the requested response. Refresh before editing.");
      }
      return saved;
    },
    async close(campaignId: string) {
      await store.update(campaigns, id(campaignId), { msftcsa_phase: firstOption + 2 });
      if (phase((await store.get(campaigns, campaignId)).msftcsa_phase) !== "closed") throw new Error("Campaign closure was not confirmed.");
      return { campaignId, phase: "closed" as const };
    },
    async reopen(itemId: string) {
      const original = await store.get(items, id(itemId)), before = item(original);
      const rows = await track(before.campaignId), cycle = before.cycle + 1;
      const next = rows.find((row) => row.cycle === cycle && row.resourceId === before.resourceId &&
        row.resourceType === before.resourceType && row.environmentId === before.environmentId && row.ownerId === before.ownerId);
      if (next) return { itemId: next.itemId, cycle };
      const nextId = crypto.randomUUID();
      const snapshot: Row = {};
      for (const column of ["msftcsa_name", "msftcsa_resourceidentifier", "msftcsa_resourcetype", "msftcsa_resourcename",
        "msftcsa_environmentkey", "msftcsa_environmentname", "msftcsa_responsibleobjectkey"]) snapshot[column] = original[column];
      await store.create(items, { ...snapshot, msftcsa_attestationitemid: nextId, msftcsa_cycle: cycle,
        msftcsa_iscurrent: true, "msftcsa_Campaign@odata.bind": `/${campaigns}(${before.campaignId})` });
      const saved = item(await store.get(items, nextId));
      if (saved.cycle !== cycle || !saved.isCurrent || saved.choice !== null) throw new Error("The new response cycle was not confirmed.");
      return { itemId: nextId, cycle };
    },
  };
}
