import ExcelJS from "exceljs";
import { membershipLabel, type AgentReport } from "./model";

type Value = string | number | null;
const MAX_ROWS = 1_048_576, MAX_COLUMNS = 16_384, MAX_TEXT = 32_767;
const creditFormat = "#,##0.00##########;[Red]-#,##0.00##########;0";
const blue = "FF0F548C", light = "FFF0F6FC", ink = "FF242424";

export function uniqueSheetName(title: string, used: Set<string>) {
  const clean = title.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim() || "Report";
  let name = clean.slice(0, 31), suffix = 1;
  while (used.has(name.toLowerCase())) {
    const tail = ` ${++suffix}`;
    name = `${clean.slice(0, 31 - tail.length)}${tail}`;
  }
  used.add(name.toLowerCase());
  return name;
}

export function validateWorkbookRow(values: readonly Value[], description: string) {
  if (values.length > MAX_COLUMNS) throw new Error(`${description} exceeds Excel's column limit. Use a narrower source report.`);
  for (const value of values) {
    if (typeof value === "string" && value.length > MAX_TEXT) {
      throw new Error(`${description} contains a cell longer than Excel's 32,767-character limit. Narrow the report or use the original CSV; no data was truncated.`);
    }
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`${description} contains credits outside the supported numeric range.`);
  }
}

export async function createAgentWorkbook(data: AgentReport) {
  const workbook = new ExcelJS.Workbook(), names = new Set<string>();
  workbook.creator = "PP CoE";
  workbook.title = data.selection.title;
  workbook.subject = "Scoped agent consumption report";
  workbook.created = new Date(data.generatedAt);
  const period = `${data.selection.startDate} through ${data.selection.endDate} UTC`;
  function sheet(title: string, headers: string[], rows: Iterable<readonly Value[]>, description = period) {
    validateWorkbookRow(headers, `${title} headers`);
    let page = 0, worksheet: ExcelJS.Worksheet;
    function start() {
      worksheet = workbook.addWorksheet(uniqueSheetName(`${title}${page ? ` ${page + 1}` : ""}`, names), {
        views: [{ state: "frozen", ySplit: 4 }],
        pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });
      worksheet.properties.defaultRowHeight = 24;
      worksheet.addRow([data.selection.title]);
      worksheet.mergeCells(1, 1, 1, Math.max(2, headers.length));
      worksheet.getRow(1).font = { name: "Calibri", size: 20, bold: true, color: { argb: blue } };
      worksheet.getRow(1).alignment = { wrapText: true, vertical: "middle" };
      worksheet.getRow(1).height = data.selection.title.length > 60 ? 84 : 36;
      worksheet.addRow([`${title} | ${description}`]);
      worksheet.mergeCells(2, 1, 2, Math.max(2, headers.length));
      worksheet.getRow(2).alignment = { wrapText: true, vertical: "middle" };
      worksheet.getRow(2).height = 42;
      worksheet.addRow([]);
      worksheet.addRow(headers);
      worksheet.getRow(4).height = 32;
      worksheet.getRow(4).eachCell((cell) => {
        cell.font = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: blue } };
        cell.alignment = { vertical: "middle", wrapText: true };
      });
      worksheet.columns.forEach((column, i) => { column.width = Math.min(48, Math.max(18, (headers[i]?.length ?? 0) + 3)); });
      worksheet.headerFooter.oddFooter = "&LPP CoE | Derived consumption report&RPage &P of &N";
      worksheet.pageSetup.printTitlesRow = "1:4";
    }
    function finish() {
      worksheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(4, worksheet.rowCount), column: headers.length } };
    }
    start();
    for (const values of rows) {
      validateWorkbookRow(values, title);
      if (worksheet!.rowCount >= MAX_ROWS) { finish(); page++; start(); }
      const row = worksheet!.addRow(values.map((value) => value === null ? "No reported activity" : value));
      let lines = 1;
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        cell.font = { name: "Calibri", size: 11, color: { argb: ink } };
        cell.alignment = { vertical: "top", wrapText: true };
        if (row.number % 2) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: light } };
        if (typeof cell.value === "number") {
          cell.numFmt = cell.value !== 0 && Math.abs(cell.value) < 0.000001 ? "0.00E+00"
            : /credits|value/i.test(headers[column - 1]) ? creditFormat : "0";
        }
        const width = Math.min(48, Math.max(worksheet!.getColumn(column).width || 18, String(cell.value ?? "").length + 2));
        worksheet!.getColumn(column).width = width;
        lines = Math.max(lines, String(cell.value ?? "").split("\n").reduce((count, text) => count + Math.max(1, Math.ceil(text.length / Math.max(1, width - 2))), 0));
      });
      row.height = Math.min(180, Math.max(24, lines * 15 + 8));
    }
    finish();
  }
  const summary: Value[][] = [
    ["Reporting period", period], ["Billed credits", data.totals.first], ["Nonbilled credits", data.totals.second], ["Total credits", data.totals.total],
    ["Selected environments", data.environments.length], ["Included members", data.members.length], ["Contributing report rows", data.rows.length],
    ["Generated at UTC", data.generatedAt], ["Current inventory read", data.inventoryLoadedAt || "Not performed"],
    ["Current schema candidate", data.selection.schemaName || "No verified current schema"],
    ["Export scope", "All activity for confirmed members, environments and dates. Discovery search and driver filters are not applied."],
    ["Coverage", "Missing activity is unknown, not zero. Credits are not currency. Environment funding is not allocated to agents."],
    ["Membership", "Exact current-schema matches are family candidates, not verified ALM. Operator-added entries are explicitly selected, not verified family matches."],
  ];
  for (const env of data.environments) summary.push([`Environment: ${env.name}`, env.totals?.total ?? null]);
  const featureTotals = new Map<string, number>();
  for (const group of data.breakdowns.find((item) => item.column === "Feature")?.groups ?? []) {
    featureTotals.set(group.value, (featureTotals.get(group.value) ?? 0) + group.totals.total);
  }
  for (const [feature, credits] of [...featureTotals].sort((a, b) => b[1] - a[1]).slice(0, 5)) summary.push([`Feature credits: ${feature}`, credits]);
  sheet("Summary", ["Measure / context", "Value"], summary);
  sheet("Members", ["Reported name", "Current name", "Environment", "Environment ID", "Resource ID", "Current schema", "Membership basis", "Identity", "Inventory read"],
    data.members.map((member) => [member.reportedNames.join(", ") || "Not reported", member.currentName || "Not resolved", member.environmentName,
      member.environmentId || "Not reported", member.resourceId || "Not reported", member.schemaName || "Not resolved", membershipLabel[member.basis],
      member.identity, data.inventoryLoadedAt || "Not performed"]));
  sheet("Environments", ["Environment", "Environment ID", "Members", "Reported activity days", "Billed credits", "Nonbilled credits", "Total credits"],
    data.environments.map((env) => [env.name, env.id || "Not reported", env.members, env.days, env.totals?.first ?? null, env.totals?.second ?? null, env.totals?.total ?? null]));
  sheet("Trends", ["Grain", "Period start UTC", "Environment", "Environment ID", "Billed credits", "Nonbilled credits", "Total credits", "Report days", "Calendar days", "Coverage"],
    data.trends.map((bucket) => [bucket.grain, bucket.key, bucket.environment.name, bucket.environment.id || "Not reported", bucket.first, bucket.second,
      bucket.total, bucket.reportedDays, bucket.calendarDays, bucket.partial ? "Partial report-day coverage" : "Report day(s) present; resource coverage not established"]));
  function* drivers(): Generator<Value[]> {
    for (const dimension of data.breakdowns) for (const group of dimension.groups) yield [dimension.column, group.value, group.member.name,
      group.member.environmentName, group.member.environmentId || "Not reported", group.member.resourceId || "Not reported",
      group.totals.first, group.totals.second, group.totals.total, group.totals.rows];
  }
  sheet("Usage breakdowns", ["Dimension", "Reported value", "Member", "Environment", "Environment ID", "Resource ID", "Billed credits", "Nonbilled credits", "Total credits", "Report rows"],
    drivers(), `${period}. Each dimension is an alternative view of the same credits. Do not sum dimensions together.`);
  const members = new Map(data.members.map((member) => [member.key, member]));
  function* sourceRows(): Generator<Value[]> {
    for (const row of data.rows) yield [...data.columns.map((column) => row.source.cells[column] ?? ""),
      members.get(row.resourceKey)!.name, membershipLabel[members.get(row.resourceKey)!.basis],
      data.daySources.find((day) => day.date === row.source.date)?.captureId || "Not available"];
  }
  sheet("Source rows", [...data.columns, "Export provenance: member", "Export provenance: membership", "Export provenance: winning capture"], sourceRows(),
    `${period}. Original cell strings for this selection only; not an original service export.`);
  const notes: Value[][] = [
    ["Report kind", "Derived FeatureDetailsPerResource consumption report; original source cells are preserved as literal text."],
    ["Tenant scope", data.scopeKey], ["Tenant identity", "A reported or operator-assigned scope is not independently verified tenant identity."],
    ["Reconciliation", "The newest LOADED capture replaces the entire row set for each reported UTC day. Original duplicates within a winning day remain."],
    ["Missing activity", "No reported activity does not prove zero consumption, deletion, deployment absence or complete reporting."],
    ["Identity", "Names are labels. Membership uses environment-qualified resource identities; manual membership is operator-provided."],
    ["Units and precision", "Credits, not currency, conversations or tokens. Aggregates use finite JavaScript numbers, not an exact-decimal financial ledger. Source numeric strings remain unchanged."],
    ["Breakdowns", "Alternative views of the same credits. Multi-value source strings remain intact; credits are not reassigned to each listed tool or knowledge source."],
    ["Funding", "Capacity-pack allocation and PAYG funding are environment facts and are not apportioned to this agent."],
    ["Sharing", "Contains resource/environment identifiers and selected source details. Review the workbook before sending it to the maker."],
  ];
  for (const field of data.breakdowns) notes.push([`Field: ${field.column}`, field.present ? `${field.populated} of ${data.rows.length} selected rows populated` : "Column unavailable in selected rows"]);
  for (const capture of data.captures) notes.push([`Capture: ${capture.id}`, `${capture.fileName} | Loaded ${capture.loadedAt} | ${capture.source}`]);
  for (const day of data.daySources) notes.push([`Winning capture: ${day.date}`, day.captureId || "Not available"]);
  sheet("Sources and notes", ["Topic", "Detail"], notes);
  for (const worksheet of workbook.worksheets) {
    if (worksheet.name === "Environments" && worksheet.rowCount > 4) {
      const rule: ExcelJS.DataBarRuleType & { color: { argb: string } } = {
        type: "dataBar", priority: 1, cfvo: [{ type: "min" }, { type: "max" }], color: { argb: blue },
      };
      worksheet.addConditionalFormatting({ ref: `G5:G${worksheet.rowCount}`, rules: [rule] });
    }
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const title = data.selection.title.replace(/[<>:"/\\|?*]/g, "-").split("").filter((char) => char.charCodeAt(0) >= 32).join("").slice(0, 90);
  return { bytes: new Uint8Array(buffer), fileName: `${title}-consumption-${data.selection.startDate}-${data.selection.endDate}.xlsx` };
}

export async function downloadAgentWorkbook(data: AgentReport) {
  const { bytes, fileName } = await createAgentWorkbook(data);
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = fileName;
  document.body.append(anchor);
  try { anchor.click(); }
  finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
