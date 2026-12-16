import { resolveAttestationResourceLink } from "./index.ts";
import type { AttestationCampaignView, AttestationItemView, AttestationResourceLink } from "./index.ts";

export interface EmailMark { type: string; attrs?: Record<string, unknown> }
export interface EmailNode {
  type: string; text?: string; attrs?: Record<string, unknown>; marks?: EmailMark[]; content?: EmailNode[];
}
export interface EmailDocument { type: "doc"; content?: EmailNode[] }
export interface OutreachTemplate {
  schemaVersion: 1; subject: string; document: EmailDocument; appUrl: string; revision: string;
}
export type OutreachCampaign = Pick<AttestationCampaignView, "campaignId" | "title" | "targetDate" | "phase" | "instructions">;
export const OUTREACH_TEMPLATE_LIMIT = 100000;
export const OUTREACH_STATE_LIMIT = 1000000;
export const OUTREACH_RECIPIENT_LIMIT = 2000;
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function outreachId(value: unknown): string {
  if (typeof value !== "string" || !GUID.test(value)) throw new Error("Invalid outreach identity.");
  return value.toLowerCase();
}
export function outreachObject(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))) throw new Error("Invalid or unsupported outreach fields.");
  return value as Record<string, unknown>;
}
export function outreachText(value: unknown, max: number, empty = false): string {
  if (typeof value !== "string" || value.length > max || (!empty && !value.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new Error("Invalid or oversized outreach text.");
  return value;
}
export function boundedOutreachJson(value: unknown, max: number): string {
  const json = JSON.stringify(value);
  if (!json || json.length > max) throw new Error("Outreach storage limit exceeded. No data was truncated or saved.");
  return json;
}
export function normalizeCmrAppUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("Enter the CMR app's HTTPS play URL."); }
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname !== "play.managedapps.cloud.microsoft" ||
    url.port || url.username || url.password || url.search || url.hash ||
    parts.length !== 2 || parts[0] !== "apps" || !GUID.test(parts[1])) {
    throw new Error("Use the CMR app's play URL: https://play.managedapps.cloud.microsoft/apps/<app-id>, without extra parameters.");
  }
  return `${url.origin}/apps/${parts[1].toLowerCase()}`;
}
export function attestationCampaignLink(appUrl: string, campaignId: string): string {
  if (!GUID.test(campaignId)) throw new Error("Cannot create a link without a valid campaign ID.");
  const url = new URL(normalizeCmrAppUrl(appUrl));
  url.searchParams.set("campaignId", outreachId(campaignId));
  return url.href;
}
function httpsLink(value: unknown): string {
  const href = outreachText(value, 2048);
  if (/\s/.test(href) || !/^https:\/\//i.test(href)) throw new Error("Email links must be safe HTTPS URLs.");
  let url: URL;
  try { url = new URL(href); } catch { throw new Error("Email links must be safe HTTPS URLs."); }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) throw new Error("Email links must be safe HTTPS URLs.");
  return url.href;
}
export function parseEmailDocument(value: unknown): EmailDocument {
  let nodes = 0, characters = 0;
  function parse(value: unknown, parent: string, depth: number): EmailNode {
    if (++nodes > 1000 || depth > 12) throw new Error("Email document is too complex.");
    const node = outreachObject(value, ["type", "content", "text", "marks", "attrs"]);
    const type = outreachText(node.type, 20);
    const allowed = parent === "" ? ["doc"] :
      parent === "paragraph" ? ["text", "hardBreak"] :
      parent === "bulletList" || parent === "orderedList" ? ["listItem"] :
      parent === "listItem" ? ["paragraph", "bulletList", "orderedList"] :
      parent === "doc" ? ["paragraph", "bulletList", "orderedList"] : [];
    if (!allowed.includes(type)) throw new Error("Unsupported email document structure.");
    const attrs = outreachObject(node.attrs ?? {}, type === "orderedList" ? ["start", "type"] : []);
    if (type === "orderedList" && ((attrs.start != null && attrs.start !== 1) || attrs.type != null)) {
      throw new Error("Unsupported ordered list attributes.");
    }
    if (type === "text") {
      const text = outreachText(node.text, 50000, true);
      if (!text || node.content !== undefined) throw new Error("Invalid email text node.");
      characters += text.length;
      if (characters > 50000) throw new Error("Email document is too long.");
      if (node.marks !== undefined && (!Array.isArray(node.marks) || node.marks.length > 5)) throw new Error("Invalid email formatting.");
      const seen = new Set<string>();
      const marks = ((node.marks ?? []) as unknown[]).map((value): EmailMark => {
        const mark = outreachObject(value, ["type", "attrs"]);
        const kind = outreachText(mark.type, 20);
        if (seen.has(kind)) throw new Error("Duplicate email formatting.");
        seen.add(kind);
        if (["bold", "italic", "underline"].includes(kind)) {
          outreachObject(mark.attrs ?? {}, []);
          return { type: kind };
        }
        if (kind === "highlight") {
          const attrs = outreachObject(mark.attrs ?? {}, ["color"]);
          if (attrs.color != null && (typeof attrs.color !== "string" || !/^#[0-9a-f]{6}$/i.test(attrs.color))) {
            throw new Error("Unsupported email highlight.");
          }
          return { type: kind, attrs: { color: attrs.color ?? "#ffff00" } };
        }
        if (kind === "link") {
          const attrs = outreachObject(mark.attrs, ["href", "target", "rel", "class", "title"]);
          if ((attrs.target != null && attrs.target !== "_blank" && attrs.target !== "_self") ||
            (attrs.rel != null && attrs.rel !== "noopener noreferrer nofollow" && attrs.rel !== "noopener noreferrer") ||
            attrs.class != null || attrs.title != null) throw new Error("Unsupported email link attributes.");
          return { type: kind, attrs: { href: httpsLink(attrs.href) } };
        }
        throw new Error("Unsupported email formatting.");
      });
      return { type, text, ...(marks.length ? { marks } : {}) };
    }
    if (node.text !== undefined || node.marks !== undefined) throw new Error("Unsupported email node fields.");
    if (type === "hardBreak") {
      if (node.content !== undefined) throw new Error("Invalid email line break.");
      return { type };
    }
    if (node.content !== undefined && !Array.isArray(node.content)) throw new Error("Invalid email content.");
    const content = ((node.content ?? []) as unknown[]).map((child) => parse(child, type, depth + 1));
    if (type !== "paragraph" && !content.length) throw new Error("Email lists and documents cannot be empty.");
    if (type === "listItem" && content[0]?.type !== "paragraph") throw new Error("A list item must start with a paragraph.");
    return { type, content };
  }
  return parse(value, "", 0) as EmailDocument;
}
export function parseOutreachTemplate(value: unknown): OutreachTemplate {
  if (typeof value === "string") {
    if (value.length > OUTREACH_TEMPLATE_LIMIT) throw new Error("Outreach template storage limit exceeded.");
    try { value = JSON.parse(value); } catch { throw new Error("Stored outreach template is invalid JSON."); }
  }
  const row = outreachObject(value, ["schemaVersion", "subject", "document", "appUrl", "revision"]);
  if (row.schemaVersion !== 1) throw new Error("Unsupported outreach template version.");
  const subject = outreachText(row.subject, 300);
  if (/[\r\n]/.test(subject)) throw new Error("Email subjects cannot contain newlines.");
  const template: OutreachTemplate = {
    schemaVersion: 1, subject, document: parseEmailDocument(row.document),
    appUrl: normalizeCmrAppUrl(outreachText(row.appUrl, 2048)), revision: outreachId(row.revision),
  };
  boundedOutreachJson(template, OUTREACH_TEMPLATE_LIMIT);
  return template;
}
export function defaultOutreachTemplate(campaign: OutreachCampaign): OutreachTemplate {
  const message = campaign.instructions?.trim() ||
    "Please review your assigned Power Platform resources in CMR and record whether each resource is still needed.";
  const content: EmailNode[] = message.replace(/\r\n?/g, "\n").split("\n\n").map((paragraph) => ({
    type: "paragraph",
    content: paragraph.split("\n").flatMap((text, index): EmailNode[] => [
      ...(index ? [{ type: "hardBreak" }] : []), ...(text ? [{ type: "text", text }] : []),
    ]),
  }));
  return {
    schemaVersion: 1, subject: `Please review your Power Platform resources: ${campaign.title}`.replace(/[\r\n]/g, " ").slice(0, 300),
    document: { type: "doc", content },
    appUrl: "", revision: crypto.randomUUID(),
  };
}
const escape = (text: string) => text.replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
export function renderEmailDocument(value: unknown): { html: string; plain: string } {
  const doc = parseEmailDocument(value);
  function render(node: EmailNode): { html: string; plain: string } {
    if (node.type === "text") {
      let html = escape(node.text!);
      let plain = node.text!;
      for (const mark of node.marks ?? []) {
        if (mark.type === "link") {
          const href = mark.attrs!.href as string;
          html = `<a href="${escape(href)}" rel="noopener noreferrer">${html}</a>`;
          plain += ` (${href})`;
        } else if (mark.type === "highlight") html = `<span style="background-color:${mark.attrs!.color}">${html}</span>`;
        else {
          const tag = ({ bold: "strong", italic: "em", underline: "u" })[mark.type]!;
          html = `<${tag}>${html}</${tag}>`;
        }
      }
      return { html, plain };
    }
    if (node.type === "hardBreak") return { html: "<br>", plain: "\n" };
    const children = (node.content ?? []).map(render);
    const tag = ({ paragraph: "p", bulletList: "ul", orderedList: "ol", listItem: "li" })[node.type];
    let plain = children.map((child) => child.plain).join("");
    if (node.type === "bulletList" || node.type === "orderedList") plain = children.map((child, i) =>
      `${node.type === "orderedList" ? `${i + 1}.` : "-"} ${child.plain.trim()}\n`).join("") + "\n";
    else if (node.type === "paragraph") plain += "\n\n";
    return { html: tag ? `<${tag}>${children.map((child) => child.html).join("")}</${tag}>` :
      children.map((child) => child.html).join(""), plain };
  }
  const result = render(doc);
  return { html: result.html, plain: result.plain.trim() };
}
export interface AttestationEmailResources {
  resources: { item: AttestationItemView; link: AttestationResourceLink }[];
  html: string;
  plain: string[];
}
export function renderAttestationEmailResources(items: AttestationItemView[],
  resourceTypeLabel: (type: string) => string = (type) => type): AttestationEmailResources {
  const resources = items.map((item) => ({ item, link: resolveAttestationResourceLink(item) }));
  const plain = resources.map(({ item, link }) =>
    `${item.resourceName} | ${resourceTypeLabel(item.resourceType)} | ${item.environmentName}\n${link.kind === "unavailable" ?
      link.reason : `${link.label}: ${link.url}${link.kind === "portal" ? `\n${link.description}` : ""}`}`);
  const html = `<table border="1" cellpadding="6" cellspacing="0"><thead><tr><th>Resource</th><th>Type</th><th>Environment</th><th>Inspect resource</th></tr></thead><tbody>${
    resources.map(({ item, link }) => `<tr><td>${escape(item.resourceName)}</td><td>${escape(resourceTypeLabel(item.resourceType))}</td><td>${
      escape(item.environmentName)}</td><td>${link.kind === "unavailable" ? escape(link.reason) :
      `<a href="${escape(link.url)}" target="_blank" rel="noopener noreferrer">${escape(link.label)}</a>${
        link.kind === "portal" ? `<br>${escape(link.description)}` : ""}`}</td></tr>`).join("")
  }</tbody></table>`;
  return { resources, html, plain };
}
export function buildOutreachEmail(campaign: OutreachCampaign, input: OutreachTemplate,
  contact: { objectId: string; displayName: string; email: string | null; status: "ready" | "excluded" } | null,
  items: AttestationItemView[]): { subject: string; html: string; plain: string } {
  const template = parseOutreachTemplate(input);
  if (campaign.phase !== "active") throw new Error("Only an active campaign can prepare maker outreach.");
  const link = attestationCampaignLink(template.appUrl, campaign.campaignId);
  const body = renderEmailDocument(template.document);
  if (contact && (contact.status !== "ready" || !contact.email)) throw new Error("This maker is not a ready recipient.");
  const selected = contact ? items.filter((item) => item.campaignId === campaign.campaignId &&
    item.ownerId === contact.objectId && item.isCurrent) : [];
  if (selected.some((item) => item.campaignPhase !== "active")) throw new Error("Campaign assignment activation is incomplete. Reload before preparing outreach.");
  if (contact && !selected.length) throw new Error("The maker has no current campaign assignments.");
  const greeting = contact ? `Hello ${contact.displayName},` : "Hello,";
  const due = campaign.targetDate ? `Advisory target date: ${campaign.targetDate}.` : "";
  let html = `<p>${escape(greeting)}</p>${body.html}`, plain = `${greeting}\n\n${body.plain}`;
  if (due) { html += `<p>${escape(due)}</p>`; plain += `\n\n${due}`; }
  if (contact) {
    const section = renderAttestationEmailResources(selected);
    html += `<p>Your current resources:</p>${section.html}`;
    plain += `\n\nYour current resources:\n\n${section.plain.join("\n\n")}`;
  }
  html += `<p><a href="${escape(link)}">Review your resources in CMR</a></p>`;
  plain += `\n\nReview your resources in CMR: ${link}`;
  return { subject: template.subject, html, plain };
}
