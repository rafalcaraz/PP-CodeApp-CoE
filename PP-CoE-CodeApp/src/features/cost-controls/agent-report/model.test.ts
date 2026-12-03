import { describe, expect, it } from "vitest";
import { reconcileCreditReports, resourceKey, type CreditReport } from "../../../shared/credit-reports";
import { buildAgentReport, discoverReportMembers, initialReportMembers, searchReportMembers, type AgentReportSelection } from "./model";
import { botId, reportRow, sampleInventory, sampleReport, selectedRange } from "./fixtures.test-support";

export function selection(): AgentReportSelection {
  const report = sampleReport(), catalog = discoverReportMembers(report, sampleInventory);
  return { ...selectedRange, scopeKey: report.scopeKey, title: "Example agent", schemaName: "family_a", grain: "week",
    members: [...initialReportMembers(catalog, resourceKey("dev", botId), "family_a"), { key: resourceKey("dev", "historical"), basis: "manual" }],
    environmentKeys: ["dev", "prod", "staging"] };
}
describe("maker report selection", () => {
  it("finds reported/current names, schemas and IDs without joining repeated names across environments", () => {
    const catalog = discoverReportMembers(sampleReport(), sampleInventory);
    for (const query of ["Example agent", "CURRENT EXAMPLE", "family_a", botId]) expect(searchReportMembers(catalog, query)).toHaveLength(3);
    expect(initialReportMembers(catalog, resourceKey("dev", "historical"), "")).toEqual([{ key: resourceKey("dev", "historical"), basis: "selected" }]);
    expect(catalog.find((member) => member.environmentId === "staging")).toMatchObject({ hasReportedRows: false });
  });
  it("exports the exact date/member/environment cohort, includes manual members once and ignores discovery filters", () => {
    const selected = selection();
    const data = buildAgentReport(sampleReport(), sampleInventory, Object.assign(selected, {
      members: [...selected.members, selected.members.at(-1)!], search: "does not match", feature: "does not match",
    }));
    expect(data.totals).toMatchObject({ first: 38, second: 2, total: 40, rows: 4 });
    expect(data.members).toHaveLength(4);
    expect(data.members.find((member) => member.resourceId === "historical")?.basis).toBe("manual");
    expect(data.environments.find((env) => env.id === "staging")?.totals).toBeNull();
    expect(data.rows.some((row) => row.source.cells.ResourceID === "unrelated-secret")).toBe(false);
    expect(data.trends.filter((bucket) => bucket.environment.id === "dev" && bucket.grain === "day").map((bucket) => bucket.total)).toEqual([12, 7]);
    expect(data.breakdowns.find((field) => field.column === "LLMModel")?.present).toBe(false);
    expect(data.breakdowns.find((field) => field.column === "Feature")?.groups.reduce((sum, group) => sum + group.totals.total, 0)).toBe(40);
    expect(buildAgentReport(sampleReport(), sampleInventory, { ...selected, environmentKeys: ["prod"] }).totals.total).toBe(21);
  });
  it("preserves reported zeros and missing days separately and retains signed adjustments", () => {
    const report = sampleReport([reportRow("2026-11-01", "dev", botId, 0, 0), reportRow("2026-11-03", "dev", botId, -2, 1)]);
    const data = buildAgentReport(report, sampleInventory, { ...selection(), endDate: "2026-11-03",
      members: [{ key: resourceKey("dev", botId), basis: "schema-match" }], environmentKeys: ["dev"] });
    expect(data.trends.filter((bucket) => bucket.grain === "day").map((bucket) => bucket.total)).toEqual([0, null, -1]);
  });
  it("uses whole-day winning captures and includes metadata only for contributing days", () => {
    const base = sampleReport();
    function capture(id: string, loadedAt: string, rows: CreditReport["rows"]): CreditReport {
      return { ...base, id, loadedAt, rows, source: "upload", fileName: `${id}.csv`, original: new Blob() };
    }
    const old = capture("old", "2026-12-01T00:00:00Z", base.rows);
    const newer = capture("new", "2026-12-02T00:00:00Z", [reportRow("2026-11-01", "dev", botId, 1, 0)]);
    const view = reconcileCreditReports([old, newer], "FeatureDetailsPerResource", "tenant:synthetic")!;
    const data = buildAgentReport(view, sampleInventory, selection(), undefined, [old, newer, capture("irrelevant", old.loadedAt, [])]);
    expect(data.totals.total).toBe(8);
    expect(data.rows).toHaveLength(3);
    expect(data.captures.map((item) => item.id)).toEqual(["old", "new"]);
    expect(data.daySources).toEqual([{ date: "2026-11-01", captureId: "new" }, { date: "2026-11-02", captureId: "old" }]);
  });
  it("rejects cross-scope, stale membership, invalid/empty choices and empty activity", () => {
    const report = sampleReport(), input = selection();
    expect(() => buildAgentReport(report, sampleInventory, { ...input, scopeKey: "another-tenant" })).toThrow(/scope changed/);
    expect(() => buildAgentReport(report, sampleInventory, { ...input, members: [{ key: "missing", basis: "manual" }] })).toThrow(/no longer available/);
    expect(() => buildAgentReport(report, undefined, { ...input, members: [{ key: resourceKey("dev", botId), basis: "schema-match" }] })).toThrow(/schema match changed/);
    expect(() => buildAgentReport(sampleReport([...report.rows, reportRow("2026-11-01", "dev", botId, 99, 0, { TenantID: "different" })]),
      sampleInventory, input)).toThrow(/multiple reported tenants/);
    expect(() => buildAgentReport(report, sampleInventory, { ...input, environmentKeys: [] })).toThrow(/at least one environment/);
    expect(() => buildAgentReport(report, sampleInventory, { ...input, members: [] })).toThrow(/at least one report member/);
    expect(() => buildAgentReport(report, sampleInventory, { ...input, startDate: "2026-11-03" })).toThrow(/start date/);
    expect(() => buildAgentReport(report, sampleInventory, { ...input, environmentKeys: ["staging"] })).toThrow(/No reported activity/);
  });
});
