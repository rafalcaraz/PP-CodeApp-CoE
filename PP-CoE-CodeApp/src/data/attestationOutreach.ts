import type { CampaignNotificationRecipient } from "@ppcoe/attestation-contract";
import { lookupUser, type UserRef } from "./userEnrichment";
import { spreadsheetText } from "../utils/csv";

export interface MakerContact {
  objectId: string; displayName: string; email: string;
  status: "ready" | "unresolved" | "no-email" | "disabled" | "duplicate" | "error";
  reason: string;
}

export function makerContactIssue(user: Pick<UserRef, "enabled" | "mail">): string | undefined {
  if (user.enabled === false) return "Known disabled account - review required";
  const mail = user.mail?.trim();
  if (!mail) return "No reported mail address - no UPN fallback";
  if (!/^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/.test(mail)) return "Invalid reported mail address";
}

export function makerContacts(entries: { objectId: string; user: UserRef | null; error?: string }[]): MakerContact[] {
  const rows = entries.map(({ objectId, user, error }): MakerContact => {
    const base = { objectId, displayName: user?.displayName || objectId, email: user?.mail?.trim().toLowerCase() ?? "" };
    if (error) return { ...base, status: "error", reason: error };
    if (!user) return { ...base, status: "unresolved", reason: "Could not locate a current user; a lookup miss does not establish a deleted account." };
    if (user.id.toLowerCase() !== objectId.toLowerCase()) return { ...base, status: "error", reason: "Directory response did not match the requested object GUID." };
    const issue = makerContactIssue(user);
    if (issue) return { ...base, status: user.enabled === false ? "disabled" : "no-email", reason: issue };
    return { ...base, status: "ready", reason: "" };
  });
  const emails = new Map<string, number>();
  for (const row of rows) if (row.status === "ready") emails.set(row.email, (emails.get(row.email) ?? 0) + 1);
  return rows.map((row) => row.status === "ready" && (emails.get(row.email) ?? 0) > 1 ?
    { ...row, status: "duplicate", reason: "Duplicate recipient address - review required" } : row);
}

export function makerRecipients(rows: MakerContact[]): CampaignNotificationRecipient[] {
  return rows.filter((row) => row.status === "ready").map(({ objectId, displayName, email }) => ({ objectId, displayName, email }));
}

export function recipientEmailsText(recipients: CampaignNotificationRecipient[]) {
  return recipients.map((row) => row.email).join("; ");
}

export function recipientTableText(recipients: CampaignNotificationRecipient[]) {
  const cell = (value: string) => spreadsheetText(value.replace(/[\t\r\n]+/g, " "));
  return ["Maker\tEmail\tEntra object ID", ...recipients.map((row) =>
    [row.displayName, row.email, row.objectId].map(cell).join("\t"))].join("\r\n");
}

export async function resolveCampaignMakerContacts(ids: string[], options: {
  signal: AbortSignal; onProgress?: (completed: number, total: number) => void;
}): Promise<MakerContact[]> {
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))];
  const results: { objectId: string; user: UserRef | null; error?: string }[] = [];
  let next = 0;
  async function worker() {
    while (next < unique.length && !options.signal.aborted) {
      const objectId = unique[next++];
      try {
        const result = await lookupUser(objectId);
        results.push(result.ok ? { objectId, user: result.data } : { objectId, user: null, error: result.error });
      } catch (error) {
        results.push({ objectId, user: null, error: error instanceof Error ? error.message : "Identity lookup failed." });
      }
      if (!options.signal.aborted) options.onProgress?.(results.length, unique.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, worker));
  if (options.signal.aborted) throw new DOMException("Contact lookup cancelled. No notification was requested.", "AbortError");
  return makerContacts(results).sort((a, b) => a.displayName.localeCompare(b.displayName));
}
