import { rowsToCsv } from "../../../utils/csv";
import { RESOURCE_FAMILIES, resourceFamily, type Relationship, type ResearchResource, type ResourceFamily } from "./model";
import { configuredEmailColumns, familyDetailColumns, type ResearchViews } from "./resourceColumns";

export const EMAIL_PREVIEW_LIMIT = 15;
export const DEFAULT_MESSAGE = "Please help us confirm which resources are still needed. If you need help reviewing or transferring any of them, please contact us.";
export function spreadsheetText(value: string) {
  const first = Array.from(value).find((character) => character.charCodeAt(0) > 32 && character.trim() !== "");
  return (first && "=+-@".includes(first)) || ["\t", "\r", "\n"].includes(value[0]) ? `'${value}` : value;
}
export function friendlyRows(resources: ResearchResource[], views: ResearchViews = {}) {
  const safe = spreadsheetText;
  if (Object.keys(views).length) {
    const definitions = new Map(RESOURCE_FAMILIES.map((family) => [family, configuredEmailColumns(family, views)]));
    const headers = new Map<string, string>();
    const used = new Set<string>();
    for (const resource of resources) {
      for (const column of definitions.get(resourceFamily(resource)) ?? []) {
        const key = JSON.stringify([column.id, column.label]);
        if (headers.has(key)) continue;
        const base = safe(column.label);
        let label = base, suffix = 2;
        while (used.has(label)) label = `${base} (${suffix++})`;
        headers.set(key, label); used.add(label);
      }
    }
    return resources.map((resource) => {
      const values = new Map((definitions.get(resourceFamily(resource)) ?? []).map((column) =>
        [JSON.stringify([column.id, column.label]), safe(column.value(resource))]));
      return Object.fromEntries([...headers].map(([key, label]) => [label, values.get(key) ?? ""]));
    });
  }
  return resources.map((r) => {
    const family = resourceFamily(r);
    const details = familyDetailColumns(family);
    const detail = (id: keyof ResearchResource) => safe(details.find((column) => column.id === id)?.value(r) ?? "");
    return {
      Resource: safe(r.name), Type: safe(r.typeLabel), Environment: safe(r.environment),
      Harness: detail("harness"), "App subtype": detail("subType"), "Flow / site state": detail("state"), "Site visibility": detail("siteVisibility"),
    };
  });
}
const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const noun = (family: ResourceFamily, count: number) => `${family === "Power Pages" ? "Power Pages site" : family.toLowerCase().slice(0, -1)}${count === 1 ? "" : "s"}`;
export function buildFollowup(resources: ResearchResource[], options: { name?: string; environmentScope?: string; columnViews?: ResearchViews; relationship: Relationship; message: string; signature: string; partial: boolean; selected: boolean }) {
  const greeting = options.name ? `Hello ${options.name},` : "Hello,";
  const relation = options.relationship === "createdBy" ? "created by you" : "currently owned by you";
  const grouped = RESOURCE_FAMILIES.map((family) => ({ family, rows: resources.filter((r) => resourceFamily(r) === family) }));
  const environments = new Set(resources.map((r) => r.environmentId.toLowerCase())).size;
  const counts = grouped.map(({ family, rows }) => `${rows.length} ${noun(family, rows.length)}`).join(", ");
  const introduction = `We are reviewing Power Platform resources ${relation}. ${options.partial ? "The loaded partial inventory includes" : options.selected ? "Your selected resource set includes" : "In this investigation, you have"} ${counts}, across ${environments} ${environments === 1 ? "environment" : "environments"} containing these resources.`;
  const scope = `${options.partial ? "Partial inventory: loaded resources only; counts are not full totals. " : ""}${options.selected ? "Selected subset; counts describe only the selection. " : ""}Investigation scope: ${options.environmentScope || "the executed environment scope"}.`;
  const groups = grouped.filter(({ rows }) => rows.length > 0).map(({ family, rows }) => ({
    family, columns: configuredEmailColumns(family, options.columnViews ?? {}), preview: rows.slice(0, EMAIL_PREVIEW_LIMIT),
    caption: `Showing ${Math.min(rows.length, EMAIL_PREVIEW_LIMIT)} of ${rows.length} ${noun(family, rows.length)}${options.partial ? " loaded" : ""}${options.selected ? " selected" : ""}.`,
  }));
  const preview = groups.flatMap((group) => group.preview);
  const plain = [greeting, introduction, scope, ...groups.map((group) =>
    [group.family, group.caption, group.columns.map((c) => c.label).join(" | "),
      ...group.preview.map((r) => group.columns.map((c) => c.value(r)).join(" | "))].join("\n")),
    options.message, "Thanks,", options.signature].filter(Boolean).join("\n\n");
  const paragraph = (value: string) => `<p>${escape(value).replace(/\r?\n/g, "<br>")}</p>`;
  const html = [paragraph(greeting), paragraph(introduction), paragraph(scope),
    ...groups.map((group) => `<h3>${escape(group.family)}</h3>${paragraph(group.caption)}<table border="1" cellpadding="6" cellspacing="0"><thead><tr>${group.columns.map((c) => `<th>${escape(c.label)}</th>`).join("")}</tr></thead><tbody>${group.preview.map((r) =>
      `<tr>${group.columns.map((c) => `<td>${escape(c.value(r))}</td>`).join("")}</tr>`).join("")}</tbody></table>`),
    paragraph(options.message), paragraph("Thanks,"), paragraph(options.signature)].join("\n");
  return { greeting, introduction, scope, groups, preview, plain, html, csv: rowsToCsv(friendlyRows(resources, options.columnViews)) };
}
export async function copyFormattedEmail(html: string, plain: string): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Formatted copying is unavailable in this host. Use Copy plain text.");
  await navigator.clipboard.write([new ClipboardItem({
    "text/html": new Blob([html], { type: "text/html" }),
    "text/plain": new Blob([plain], { type: "text/plain" }),
  })]);
}
