import ExcelJS from "exceljs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { resourceKey } from "../../../shared/credit-reports";
import { buildAgentReport } from "./model";
import { botId, sampleInventory, sampleReport, selectedRange } from "./fixtures.test-support";
import { createAgentWorkbook, uniqueSheetName, validateWorkbookRow } from "./workbook";

describe("maker Excel workbook", () => {
  it("creates a styled XLSX with scoped literal source cells, numeric totals and provenance", async () => {
    const report = sampleReport();
    const data = buildAgentReport(report, sampleInventory, { ...selectedRange, scopeKey: report.scopeKey,
      title: "Example / maker", schemaName: "family_a", grain: "week", environmentKeys: ["dev", "staging"],
      members: [{ key: resourceKey("dev", botId), basis: "schema-match" }, { key: resourceKey("staging", botId), basis: "schema-match" }] });
    const { bytes, fileName } = await createAgentWorkbook(data);
    expect(fileName).toBe("Example - maker-consumption-2026-11-01-2026-11-02.xlsx");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(new Uint8Array(bytes).buffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Summary", "Members", "Environments", "Trends", "Usage breakdowns", "Source rows", "Sources and notes"]);
    const summary = workbook.getWorksheet("Summary")!, source = workbook.getWorksheet("Source rows")!;
    expect(summary.getCell("B8").value).toBe(17);
    expect(typeof summary.getCell("B8").value).toBe("number");
    expect(summary.views[0]).toMatchObject({ state: "frozen", ySplit: 4 });
    expect(summary.autoFilter).toBeTruthy();
    expect(summary.getCell("A4").font.bold).toBe(true);
    expect(source.rowCount).toBe(6);
    expect(source.getRow(5).getCell(report.columns.indexOf("ResourceID") + 1).value).toBe(botId);
    expect(source.getRow(5).getCell(report.columns.indexOf("BilledCredits") + 1).value).toBe("10");
    expect(source.getRow(5).getCell(report.columns.indexOf("KnowledgeSources") + 1).value).toBe("=HYPERLINK(\"https://invalid.example\", \"literal\")");
    const zip = unzipSync(bytes), xml = Object.entries(zip).filter(([name]) => name.endsWith(".xml")).map(([, value]) => strFromU8(value)).join("\n");
    expect(xml).not.toContain("unrelated-secret");
    expect(xml).not.toMatch(/<f(?:\s|>)/);
    expect(Object.keys(zip).some((name) => name.includes("externalLinks"))).toBe(false);
    expect(xml).toContain("No reported activity");
    expect(xml).toContain("dataBar");
    expect(xml).toContain("capture-a");
  });
  it("handles Excel naming constraints and rejects cell/column loss instead of truncating", () => {
    const used = new Set<string>();
    const first = uniqueSheetName("'Invalid / name:* [with] ? characters and a very long suffix'", used);
    const next = uniqueSheetName("'INVALID / NAME:* [WITH] ? CHARACTERS AND A VERY LONG SUFFIX'", used);
    expect(first).not.toMatch(/[[\]:*?/\\]/);
    expect(next.toLowerCase()).not.toBe(first.toLowerCase());
    expect(next.length).toBeLessThanOrEqual(31);
    expect(() => validateWorkbookRow(["x".repeat(32768)], "Source rows")).toThrow(/no data was truncated/);
    expect(() => validateWorkbookRow(Array(16385).fill("value"), "Source rows")).toThrow(/column limit/);
    expect(() => validateWorkbookRow([Infinity], "Totals")).toThrow(/numeric range/);
  });
});
