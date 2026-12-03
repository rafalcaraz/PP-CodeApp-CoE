import type { ConsumptionInventory, CreditReportRow, ReconciledCreditReport } from "../../../shared/credit-reports";
export const botId = "0001234567890123456789012";
export function reportRow(date: string, env: string, id: string, first: number, second: number, extra: Record<string, string> = {}): CreditReportRow {
  const cells = { ConsumptionDate: date, TenantID: "synthetic", EnvironmentID: env, EnvironmentName: env,
    ResourceID: id, ResourceName: id === botId ? "Example agent" : id, ResourceType: "Bot",
    BilledCredits: String(first), NonBilledCredits: String(second), Feature: "Answers", ...extra };
  return { date, environmentId: env, environmentName: env, first, second, cells };
}
export function sampleReport(rows: readonly CreditReportRow[] = [
  reportRow("2026-11-01", "dev", botId, 10, 2, { KnowledgeSources: "=HYPERLINK(\"https://invalid.example\", \"literal\")", ExtraColumn: "original" }),
  reportRow("2026-11-02", "dev", botId, 5, 0, { Feature: "Tools" }),
  reportRow("2026-11-01", "prod", botId, 20, 1),
  reportRow("2026-11-02", "dev", "historical", 3, -1),
  reportRow("2026-11-03", "dev", botId, 1000, 0),
  reportRow("2026-11-01", "unselected", "unrelated-secret", 999, 0),
]): ReconciledCreditReport {
  return { id: "derived", schemaVersion: 1, name: "FeatureDetailsPerResource", granularity: "Daily", source: "reconciled",
    loadedAt: "2026-12-01T10:00:00Z", observedRange: { startDate: "2026-11-01", endDate: "2026-11-03" }, scopeKey: "tenant:synthetic",
    captureIds: ["capture-a", "irrelevant"], daySources: Object.fromEntries(rows.map((row) => [row.date, "capture-a"])),
    columns: [...new Set(rows.flatMap((row) => Object.keys(row.cells)))], rows };
}
export const sampleInventory: ConsumptionInventory = {
  loadedAt: "2026-12-01T11:00:00Z",
  agents: ["dev", "prod", "staging"].map((environmentId) => ({ environmentId, resourceId: botId, schemaName: "family_a", name: "Current example agent" })),
  environments: ["dev", "prod", "staging"].map((id) => ({ id, name: id, groupId: "", groupName: "", type: "Sandbox" })),
};
export const selectedRange = { startDate: "2026-11-01", endDate: "2026-11-02" };
