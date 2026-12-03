import {
  consumptionRange, consumptionTimeline, prepareConsumptionRows, reportedWorkloads, resourceKey, totalConsumption,
  type ConsumptionGrain, type ConsumptionInventory, type ConsumptionRow, type CreditReport, type ReconciledCreditReport, type ReportRange,
} from "../../../shared/credit-reports";

export type Membership = "selected" | "schema-match" | "manual";
export const membershipLabel: Record<Membership, string> = {
  selected: "Selected reported entry", "schema-match": "Exact current-schema candidate", manual: "Operator-added entry",
};
export const breakdownColumns = ["Product", "Feature", "ScenarioName", "Channel", "LLMModel", "ToolUsed", "KnowledgeSources", "HarnessType", "ResourceType"] as const;
export interface AgentReportMember {
  key: string; name: string; currentName: string; reportedNames: readonly string[];
  environmentKey: string; environmentId: string | null; environmentName: string;
  resourceId: string; schemaName: string; identity: string; hasReportedRows: boolean;
}
export interface AgentReportSelection extends ReportRange {
  scopeKey: string; title: string; schemaName: string;
  members: readonly { key: string; basis: Membership }[];
  environmentKeys: readonly string[]; grain: ConsumptionGrain;
}

export function discoverReportMembers(report: ReconciledCreditReport, inventory?: ConsumptionInventory): AgentReportMember[] {
  const rows = prepareConsumptionRows(report.rows, inventory);
  const members = new Map(reportedWorkloads(rows, "total").map((row): [string, AgentReportMember] => [row.key, {
    key: row.key, name: row.name, currentName: row.currentNames.join(", "), reportedNames: row.reportedNames,
    environmentKey: row.environmentId ?? `unresolved:${row.environmentName}`, environmentId: row.environmentId,
    environmentName: row.environmentName,     resourceId: row.resourceId, schemaName: row.schemaName, hasReportedRows: true,
    identity: row.status === "matched" ? "Current inventory match" : row.status === "incomplete" ? "Reported identity incomplete"
      : row.status === "ambiguous" ? "Current identity needs review" : "Reported identity only",
  }]));
  const inventoryGroups = new Map<string, ConsumptionInventory["agents"][number][]>();
  for (const agent of inventory?.agents ?? []) {
    if (!agent.environmentId.trim() || !agent.resourceId.trim()) continue;
    const key = resourceKey(agent.environmentId, agent.resourceId);
    const group = inventoryGroups.get(key) ?? [];
    group.push(agent); inventoryGroups.set(key, group);
  }
  for (const [key, agents] of inventoryGroups) {
    if (members.has(key)) continue;
    const agent = agents[0], environmentId = agent.environmentId.trim().toLowerCase();
    const schemas = new Set(agents.map((item) => item.schemaName.trim().toLowerCase()));
    members.set(key, {
      key, name: agent.name || agent.resourceId, currentName: agent.name, reportedNames: [],
      environmentKey: environmentId, environmentId,
      environmentName: inventory?.environments.find((env) => env.id.trim().toLowerCase() === environmentId)?.name || environmentId,
      resourceId: agent.resourceId, schemaName: schemas.size === 1 ? [...schemas][0] : "", hasReportedRows: false,
      identity: schemas.size === 1 ? "Current inventory; no loaded resource rows" : "Current identity needs review",
    });
  }
  return [...members.values()].sort((a, b) => a.name.localeCompare(b.name) || a.environmentName.localeCompare(b.environmentName) || a.key.localeCompare(b.key));
}

export function searchReportMembers(members: readonly AgentReportMember[], query: string) {
  const search = query.trim().toLowerCase();
  return members.filter((member) => [member.name, member.currentName, ...member.reportedNames, member.resourceId, member.schemaName,
    member.environmentName, member.environmentId || ""].some((value) => value.toLowerCase().includes(search)));
}

export function initialReportMembers(members: readonly AgentReportMember[], key: string, schemaName: string) {
  const schema = schemaName.trim().toLowerCase();
  return members.filter((member) => member.key === key || (!!schema && member.schemaName === schema))
    .map((member) => ({ key: member.key, basis: schema && member.schemaName === schema ? "schema-match" as const : "selected" as const }));
}

function aggregate(rows: readonly ConsumptionRow[], keyOf: (row: ConsumptionRow) => string) {
  const groups = new Map<string, ConsumptionRow[]>();
  for (const row of rows) {
    const key = keyOf(row), group = groups.get(key) ?? [];
    group.push(row); groups.set(key, group);
  }
  return [...groups].map(([key, records]) => ({ key, totals: totalConsumption(records) }))
    .sort((a, b) => b.totals.total - a.totals.total || a.key.localeCompare(b.key));
}

export function buildAgentReport(report: ReconciledCreditReport, inventory: ConsumptionInventory | undefined,
  selection: AgentReportSelection, generatedAt = new Date().toISOString(),
  captures: readonly Pick<CreditReport, "id" | "fileName" | "loadedAt" | "source">[] = []) {
  if (report.name !== "FeatureDetailsPerResource" || report.scopeKey !== selection.scopeKey) {
    throw new Error("The resource report scope changed. Close this report and select the agent again.");
  }
  const tenants = new Set(report.rows.map((row) => row.cells.TenantID?.trim().toLowerCase()).filter(Boolean));
  if (tenants.size > 1) throw new Error("This report contains multiple reported tenants. Load a single-tenant report before creating a maker report.");
  if (!selection.title.trim()) throw new Error("Enter a report title.");
  if (selection.title.length > 160) throw new Error("Keep the report title within 160 characters.");
  if (!selection.startDate || !selection.endDate) throw new Error("Choose both reporting dates.");
  const range = consumptionRange([], selection);
  if (!range) throw new Error("Choose a reporting period.");
  const available = new Map(discoverReportMembers(report, inventory).map((member) => [member.key, member]));
  const selected = [...new Map(selection.members.map((member) => [member.key, member])).values()];
  if (!selected.length) throw new Error("Choose at least one report member.");
  if (!selection.environmentKeys.length) throw new Error("Choose at least one environment.");
  const members = selected.map((selectedMember) => {
    const member = available.get(selectedMember.key);
    if (!member) throw new Error("A selected member is no longer available. Review the report members.");
    if (selectedMember.basis === "schema-match" && (!selection.schemaName || member.schemaName !== selection.schemaName)) {
      throw new Error("A current-schema match changed. Review the report members.");
    }
    return { ...member, basis: selectedMember.basis };
  });
  const environmentKeys = new Set(selection.environmentKeys);
  if ([...environmentKeys].some((key) => !members.some((member) => member.environmentKey === key))) {
    throw new Error("A selected environment no longer belongs to these members. Review the environments.");
  }
  const includedMembers = members.filter((member) => environmentKeys.has(member.environmentKey));
  const included = new Map(includedMembers.map((member) => [member.key, member]));
  const rows = prepareConsumptionRows(report.rows, inventory).filter((row) =>
    included.has(row.resourceKey) && row.source.date >= range.startDate && row.source.date <= range.endDate);
  if (!rows.length) throw new Error("No reported activity matches these members, environments and dates. Adjust the selection; missing activity is not zero.");
  const totals = totalConsumption(rows);
  const environments = [...environmentKeys].map((key) => {
    const member = includedMembers.find((item) => item.environmentKey === key)!;
    const records = rows.filter((row) => included.get(row.resourceKey)?.environmentKey === key);
    return { key, name: member.environmentName, id: member.environmentId, totals: records.length ? totalConsumption(records) : null,
      members: includedMembers.filter((item) => item.environmentKey === key).length, days: new Set(records.map((row) => row.source.date)).size };
  });
  const trends = environments.flatMap((env) => {
    const records = rows.filter((row) => included.get(row.resourceKey)?.environmentKey === env.key);
    const grains: ConsumptionGrain[] = selection.grain === "day" ? ["day"] : ["day", selection.grain];
    return grains.flatMap((grain) => consumptionTimeline(records, report.rows, range, grain).map((bucket) => ({ ...bucket, environment: env, grain })));
  });
  const breakdowns = breakdownColumns.map((column) => {
    const present = rows.some((row) => Object.hasOwn(row.source.cells, column));
    const groups = present ? aggregate(rows, (row) => JSON.stringify([row.resourceKey,
      !Object.hasOwn(row.source.cells, column) ? "Column unavailable" : row.source.cells[column] || "Not reported"])) : [];
    return { column, present, populated: rows.filter((row) => !!row.source.cells[column]?.trim()).length,
      groups: groups.map((group) => {
        const [key, value] = JSON.parse(group.key) as [string, string];
        return { member: included.get(key)!, value, totals: group.totals };
      }) };
  });
  const days = [...new Set(rows.map((row) => row.source.date))].sort();
  const daySources = days.map((date) => ({ date, captureId: report.daySources[date] }));
  const contributing = new Set(daySources.map((day) => day.captureId));
  return {
    selection: { ...selection, title: selection.title.trim(), members: includedMembers.map(({ key, basis }) => ({ key, basis })) },
    generatedAt, inventoryLoadedAt: inventory?.loadedAt, scopeKey: report.scopeKey,
    members: includedMembers, environments, rows, columns: report.columns, totals, trends, breakdowns, daySources,
    captures: captures.filter((capture) => contributing.has(capture.id)).map(({ id, fileName, loadedAt, source }) => ({ id, fileName, loadedAt, source })),
  };
}
export type AgentReport = ReturnType<typeof buildAgentReport>;
