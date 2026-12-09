import { beforeEach, expect, it, vi } from "vitest";
const { lookupUser } = vi.hoisted(() => ({ lookupUser: vi.fn() }));
vi.mock("./userEnrichment", () => ({ lookupUser }));
import { makerContacts, makerRecipients, recipientEmailsText, recipientTableText, resolveCampaignMakerContacts } from "./attestationOutreach";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const user = { id, displayName: "Example maker", mail: "maker@example.invalid", upn: "fallback@example.invalid", enabled: true };
beforeEach(() => vi.resetAllMocks());
it("keeps lookup misses, missing mail, disabled users and duplicate mail out of recipients without UPN fallback", () => {
  expect(makerContacts([{ objectId: id, user: null }])[0].status).toBe("unresolved");
  expect(makerContacts([{ objectId: id, user: { ...user, mail: undefined } }])[0].status).toBe("no-email");
  expect(makerContacts([{ objectId: id, user: { ...user, enabled: false } }])[0].status).toBe("disabled");
  const rows = makerContacts([{ objectId: id, user }, { objectId: other, user: { ...user, id: other, mail: "MAKER@example.invalid" } }]);
  expect(rows.map((row) => row.status)).toEqual(["duplicate", "duplicate"]);
  expect(makerRecipients(rows)).toEqual([]);
});
it("rejects a mismatched directory identity and protects spreadsheet copies without altering email addresses", () => {
  expect(makerContacts([{ objectId: other, user }])[0].status).toBe("error");
  const recipients = makerRecipients(makerContacts([{ objectId: id, user: { ...user, displayName: " =HYPERLINK()\tvalue" } }]));
  expect(recipientEmailsText(recipients)).toBe("maker@example.invalid");
  expect(recipientTableText(recipients)).toContain("' =HYPERLINK() value\tmaker@example.invalid");
});
it("resolves only the deduplicated captured identities and retains per-contact lookup failures", async () => {
  lookupUser.mockResolvedValueOnce({ ok: true, data: user }).mockResolvedValueOnce({ ok: false, error: "Directory access denied" });
  const rows = await resolveCampaignMakerContacts([id, id, other], { signal: new AbortController().signal });
  expect(lookupUser).toHaveBeenCalledTimes(2);
  expect(rows.find((row) => row.objectId === other)).toMatchObject({ status: "error", reason: "Directory access denied" });
  expect(makerRecipients(rows)).toEqual([{ objectId: id, displayName: user.displayName, email: user.mail }]);
});
it("cancellation does not return a success-shaped partial contact list", async () => {
  const controller = new AbortController();
  lookupUser.mockImplementation(async () => { controller.abort(); return { ok: true, data: user }; });
  await expect(resolveCampaignMakerContacts([id, other], { signal: controller.signal })).rejects.toThrow(/cancelled/);
});
