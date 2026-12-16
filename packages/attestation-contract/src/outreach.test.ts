import { test } from "node:test";
import assert from "node:assert/strict";
import { createAttestationRowsClient } from "./crud.ts";
import type { AttestationRows } from "./crud.ts";
import type { AttestationItemView } from "./index.ts";
import { defaultOutreachTemplate, parseOutreachTemplate, parseEmailDocument, renderEmailDocument,
  buildOutreachEmail, prepareOutreach, parsePreparedOutreach, parseManualOutreach, outreachContactStatus,
  normalizeCmrAppUrl, attestationCampaignLink, outreachEmail, outreachEtag, renderAttestationEmailResources } from "./outreach.ts";

const campaignId = "11111111-1111-4111-8111-111111111111";
const maker = "22222222-2222-4222-8222-222222222222";
const otherMaker = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const itemId = "55555555-5555-4555-8555-555555555555";
const otherItemId = "66666666-6666-4666-8666-666666666666";
const campaign = { campaignId, title: "Resource review", phase: "active" as const, targetDate: "2026-12-31",
  description: "PRIVATE DESCRIPTION", queryText: "PRIVATE QUERY", instructions: "Please review the resources you own." };
const appUrl = `https://play.managedapps.cloud.microsoft/apps/${campaignId}`;
function template() { return { ...defaultOutreachTemplate(campaign), appUrl }; }
function resource(objectId = maker, id = itemId): AttestationItemView {
  return { itemId: id, campaignId, campaignTitle: campaign.title, instructions: "", campaignPhase: "active",
    resourceId: id, resourceType: "microsoft.powerapps/canvasapps", resourceName: objectId === maker ? "<Maker's app>" : "OTHER PRIVATE APP",
    environmentId: campaignId, environmentName: "Example environment", ownerId: objectId,
    cycle: 1, isCurrent: true, choice: null, comment: "", submittedAt: null };
}
function fixture() {
  let version = 1;
  const parent: Record<string, unknown> = {
    msftcsa_attestationcampaignid: campaignId, msftcsa_name: campaign.title, msftcsa_phase: 937670001,
    msftcsa_emailtemplate: JSON.stringify(template()), msftcsa_manualoutreach: null,
    "@odata.etag": 'W/"1"',
  };
  const users: Record<string, Record<string, unknown>[]> = {
    [maker]: [{ systemuserid: maker, azureactivedirectoryobjectid: maker, fullname: "Example maker",
      internalemailaddress: "maker@example.invalid", isdisabled: false, accessmode: 0 }],
    [otherMaker]: [{ systemuserid: otherMaker, azureactivedirectoryobjectid: otherMaker, fullname: "Other maker",
      internalemailaddress: "other@example.invalid", isdisabled: false, accessmode: 0 }],
  };
  const itemRows = [resource(), resource(otherMaker, otherItemId)].map((item) => ({
    msftcsa_attestationitemid: item.itemId, _msftcsa_campaign_value: item.campaignId,
    msftcsa_campaigntitle: campaign.title, msftcsa_campaigninstructions: "", msftcsa_campaignphase: 937670001,
    msftcsa_resourceidentifier: item.resourceId, msftcsa_resourcename: item.resourceName, msftcsa_resourcetype: item.resourceType,
    msftcsa_environmentkey: item.environmentId, msftcsa_environmentname: item.environmentName,
    msftcsa_responsibleobjectkey: item.ownerId, msftcsa_cycle: 1, msftcsa_iscurrent: true,
  }));
  const writes: { changes: Record<string, unknown>; etag: string }[] = [];
  const lists: { table: string; select?: string[] }[] = [];
  let admin = true;
  const store: AttestationRows = {
    async list(table, options) {
      lists.push({ table, select: options.select });
      if (table === "teams") return { rows: [] };
      if (table === "systemusers") {
        if (options.filter?.includes("EqualUserId")) return { rows: [{
          systemuserid: actorId, azureactivedirectoryobjectid: actorId, fullname: "Actual administrator",
          systemuserroles_association: admin ? [{ name: "Maker Attestation Administrator" }] : [],
        }] };
        const key = options.filter!.split(" eq ")[1];
        return { rows: users[key] ?? [] };
      }
      if (table === "msftcsa_attestationitems") return { rows: itemRows };
      return { rows: [parent] };
    },
    async get() { return structuredClone(parent); },
    async create() { assert.fail("Outreach must not create records."); },
    async update() { assert.fail("Outreach must never use unconditional update."); },
    async updateConditional(_table, _id, changes, etag) {
      assert.equal(etag, parent["@odata.etag"], "conditional ETag");
      writes.push({ changes, etag });
      Object.assign(parent, changes, { "@odata.etag": `W/"${++version}"` });
    },
  };
  return { store, parent, users, itemRows, writes, lists, client: createAttestationRowsClient(store),
    nonAdmin() { admin = false; } };
}
test("the editable default starts with the campaign Maker Message and composition frames a formal email", () => {
  const configured = { ...campaign, instructions: "Please review your resources.\r\nRecord each decision.\r\n\r\nThank you." };
  const initial = defaultOutreachTemplate(configured);
  assert.equal(initial.appUrl, "", "the destination must be explicitly configured");
  assert.equal(renderEmailDocument(initial.document).plain,
    "Please review your resources.\nRecord each decision.\n\nThank you.");
  assert.ok(renderEmailDocument(defaultOutreachTemplate({ ...campaign, instructions: "" }).document).plain.includes("Please review"));
  const draft = buildOutreachEmail(configured, { ...initial, appUrl }, null, []);
  assert.equal(draft.plain, `Hello,\n\nPlease review your resources.\nRecord each decision.\n\nThank you.\n\n` +
    `Advisory target date: 2026-12-31.\n\nReview your resources in CMR: ${appUrl}?campaignId=${campaignId}`);
  assert.equal((draft.html.match(/Hello,/g) ?? []).length, 1);
});
test("strict rich documents canonicalize harmless Tiptap defaults and render safe equivalent content", () => {
  const document = { type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "Hello <Admin> & maker", marks: [
      { type: "bold" }, { type: "italic" }, { type: "underline" }, { type: "highlight" },
      { type: "link", attrs: { href: "https://example.invalid/review?a=1&b=2", target: "_blank",
        rel: "noopener noreferrer nofollow", class: null, title: null } },
    ] }, { type: "hardBreak" }, { type: "text", text: "Next line" }] },
    { type: "orderedList", attrs: { start: 1, type: null }, content: [{ type: "listItem",
      content: [{ type: "paragraph", content: [{ type: "text", text: "First" }] }] }] },
  ] };
  const parsed = parseOutreachTemplate({ ...template(), document });
  assert.deepEqual(parseOutreachTemplate(JSON.stringify(parsed)), parsed);
  const rendered = renderEmailDocument(parsed.document);
  assert.match(rendered.html, /<strong>Hello &lt;Admin&gt; &amp; maker<\/strong>/);
  assert.match(rendered.html, /background-color:#ffff00/);
  assert.match(rendered.html, /a=1&amp;b=2/);
  assert.match(rendered.html, /<ol><li><p>First/);
  assert.match(rendered.plain, /Next line\n\n1\. First/);
});
test("rich documents reject unknown nodes, raw HTML, CSS, unsafe URLs and attributes with bounded complexity", () => {
  const paragraph = (node: unknown) => ({ type: "doc", content: [{ type: "paragraph", content: [node] }] });
  for (const document of [
    { type: "doc", content: [{ type: "html", text: "<img>" }] },
    { type: "doc", content: [{ type: "heading", content: [] }] },
    { type: "doc", content: [{ type: "paragraph", attrs: { style: "color:red" } }] },
    paragraph({ type: "text", text: "x", marks: [{ type: "highlight", attrs: { color: "red;background:url(x)" } }] }),
    ...["javascript:alert(1)", "data:text/html,test", "http://example.invalid", "https://user:pass@example.invalid",
      "https://example.invalid/\nattack"].map((href) =>
      paragraph({ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] })),
    paragraph({ type: "text", text: "x", marks: [{ type: "link", attrs: { href: appUrl, onclick: "x" } }] }),
    paragraph({ type: "text", text: "x", marks: [{ type: "link", attrs: { href: appUrl, class: "injected" } }] }),
    { type: "doc", content: [{ type: "orderedList", attrs: { start: 2 }, content: [] }] },
    paragraph({ type: "text", text: "x".repeat(50001) }),
    { type: "doc", content: Array.from({ length: 1001 }, () => ({ type: "paragraph" })) },
    paragraph({ type: "hardBreak", content: [] }),
  ]) assert.throws(() => parseEmailDocument(document));
  assert.throws(() => parseOutreachTemplate({ ...template(), subject: "header\r\nBCC:bad" }));
  assert.throws(() => parseOutreachTemplate({ ...template(), extra: true }));
  assert.throws(() => parseOutreachTemplate({ ...template(), appUrl: "" }));
  assert.throws(() => parseOutreachTemplate(" ".repeat(100001)));
  let nested: unknown = { type: "paragraph" };
  for (let i = 0; i < 10; i++) nested = { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }, nested] }] };
  assert.throws(() => parseEmailDocument({ type: "doc", content: [nested] }), /complex/);
});
test("canonical CMR URL validation cannot link to arbitrary hosts, parameter hints or administration URLs", () => {
  assert.equal(normalizeCmrAppUrl(` ${appUrl}/ `), appUrl);
  assert.equal(attestationCampaignLink(appUrl, campaignId), `${appUrl}?campaignId=${campaignId}`);
  assert.throws(() => attestationCampaignLink(appUrl, "not-a-guid"),
    { message: "Cannot create a link without a valid campaign ID." });
  for (const url of [appUrl + "?campaignId=x", appUrl + "#admin", appUrl + "/admin", appUrl.replace("https:", "http:"),
    appUrl.replace("cloud.microsoft", "cloud.microsoft.evil.invalid"), appUrl.replace("/apps/", "/admin/")]) {
    assert.throws(() => normalizeCmrAppUrl(url));
  }
});
test("generic BCC composition never adds identities/resources/private campaign context; individual drafts isolate all current items", () => {
  const contact = { objectId: maker, displayName: "Maker <One>", email: "maker@example.invalid", status: "ready" as const };
  const items = [resource(), resource(otherMaker, otherItemId), { ...resource(maker, actorId), isCurrent: false }];
  const bcc = buildOutreachEmail(campaign, template(), null, items);
  for (const absent of ["Maker <One>", "Example environment", "Maker's app", "OTHER PRIVATE APP",
    "PRIVATE DESCRIPTION", "PRIVATE QUERY"]) assert.ok(!bcc.html.includes(absent) && !bcc.plain.includes(absent));
  assert.match(bcc.plain, /Please review the resources you own/);
  assert.match(bcc.plain, /Advisory target date: 2026-12-31/);
  const individual = buildOutreachEmail(campaign, template(), contact, items);
  assert.match(individual.html, /Hello Maker &lt;One&gt;/);
  assert.match(individual.html, /&lt;Maker&#39;s app&gt;/);
  assert.ok(!individual.plain.includes("OTHER PRIVATE APP"));
  const many = Array.from({ length: 220 }, (_, i) => ({ ...resource(), resourceName: `Resource ${i}` }));
  assert.match(buildOutreachEmail(campaign, template(), contact, many).plain, /Resource 219/);
  assert.throws(() => buildOutreachEmail(campaign, template(), { ...contact, objectId: actorId }, items), /no current/);
  assert.throws(() => buildOutreachEmail(campaign, template(), contact,
    [resource(), { ...resource(maker, actorId), campaignPhase: "closed" }]), /activation is incomplete/);
});
test("the reusable resource section preserves legacy table/plain formatting, safe links and friendly type labels", () => {
  const direct = { ...resource(), resourceName: "<Review & app>", environmentName: 'Environment "One"' };
  const portal = { ...resource(maker, actorId), resourceType: "microsoft.powerapps/modeldrivenapps" as const };
  const unavailable = { ...resource(maker, otherItemId), resourceId: "invalid" };
  const items = [direct, portal, unavailable];
  const friendly = (type: string) => type === "microsoft.powerapps/modeldrivenapps" ? "Model-driven app" : "<Canvas & app>";
  const section = renderAttestationEmailResources(items, friendly);
  assert.equal(section.resources.length, 3);
  assert.equal(section.resources[0].item, direct);
  assert.equal(section.resources[0].link.kind, "direct");
  assert.equal(section.resources[1].link.kind, "portal");
  assert.equal(section.resources[2].link.kind, "unavailable");
  assert.ok(section.html.startsWith('<table border="1" cellpadding="6" cellspacing="0"><thead><tr>' +
    "<th>Resource</th><th>Type</th><th>Environment</th><th>Inspect resource</th>"));
  assert.match(section.html, /&lt;Review &amp; app&gt;/);
  assert.match(section.html, /&lt;Canvas &amp; app&gt;/);
  assert.match(section.html, /Environment &quot;One&quot;/);
  for (const [index, { item, link }] of section.resources.entries()) {
    const target = link.kind === "unavailable" ? link.reason :
      `${link.label}: ${link.url}${link.kind === "portal" ? `\n${link.description}` : ""}`;
    assert.equal(section.plain[index], `${item.resourceName} | ${friendly(item.resourceType)} | ${item.environmentName}\n${target}`);
    if (link.kind === "portal") assert.ok(section.html.includes(`<br>${link.description}`));
    if (link.kind !== "unavailable") {
      assert.ok(section.html.includes(`href="${link.url.replaceAll("&", "&amp;")}" target="_blank" rel="noopener noreferrer"`));
    }
  }
  const contact = { objectId: maker, displayName: "Example maker", email: "maker@example.invalid", status: "ready" as const };
  const draft = buildOutreachEmail(campaign, template(), contact, items);
  const shared = renderAttestationEmailResources(items);
  assert.ok(draft.html.includes(shared.html));
  assert.ok(draft.plain.includes(shared.plain.join("\n\n")));
});
test("work email and ETags reject identity shortcuts, header injection and wildcard writes", () => {
  assert.equal(outreachEmail(" Maker@Example.invalid "), "maker@example.invalid");
  for (const email of ["", "UPN", "A <a@example.invalid>", "a@example.invalid;b@example.invalid",
    "a@example.invalid\r\nbcc:b@example.invalid"]) assert.throws(() => outreachEmail(email));
  for (const etag of ["*", "", undefined, 'W/"abc"', '"12"\r\nX: bad']) assert.throws(() => outreachEtag(etag));
});
test("manual state parsing is strict, bounded and rejects unknown records, invalid dates and duplicate identities", () => {
  assert.deepEqual(parseManualOutreach(null), {});
  assert.throws(() => parseManualOutreach({ schemaVersion: 2, records: {} }));
  assert.throws(() => parseManualOutreach({ schemaVersion: 1, records: { bad: {} } }));
  assert.throws(() => parseManualOutreach(" ".repeat(1000001)));
  assert.throws(() => parseManualOutreach({ schemaVersion: 1, records: Object.fromEntries(
    Array.from({ length: 2001 }, (_, i) => [String(i), {}])) }));
  const record = { objectId: maker, email: "maker@example.invalid", mode: "bcc", recordedAt: "2026-12-01T10:00:00.000Z",
    actorId, operationId: campaignId, templateRevision: campaignId, fingerprint: "a".repeat(64) };
  for (const patch of [{ recordedAt: "2026-02-30T10:00:00.000Z" }, { actorId: "forged" },
    { fingerprint: "not-a-digest" }, { subject: "must-not-store-email" }, { objectId: otherMaker }]) {
    assert.throws(() => parseManualOutreach({ schemaVersion: 1, records: { [maker]: { ...record, ...patch } } }));
  }
});
test("outreach uses a separate schema preflight and null old campaign fields remain readable", async () => {
  const { client, parent, store, writes } = fixture();
  delete parent.msftcsa_emailtemplate; delete parent.msftcsa_manualoutreach;
  assert.equal((await client.loadOutreach(campaignId)).template, null);
  assert.equal(writes.length, 0);
  const list = store.list;
  store.list = async (table, options) => {
    if (options.select?.includes("msftcsa_emailtemplate")) throw new Error("Old schema");
    return list(table, options);
  };
  await assert.rejects(() => client.loadOutreach(campaignId), /matching additive Campaign schema/);
  assert.equal((await client.track(campaignId)).length, 2);
});
test("resolved contacts label exceptions, exclude missing/disabled/noninteractive/duplicate identities and never use UPN", async () => {
  for (const patch of [
    { internalemailaddress: null, domainname: "upn@example.invalid" },
    { isdisabled: true }, { accessmode: 4 }, { applicationid: actorId }, { azureactivedirectoryobjectid: actorId },
  ]) {
    const { client, users } = fixture();
    Object.assign(users[maker][0], patch);
    const contact = (await client.loadOutreach(campaignId)).contacts.find((row) => row.objectId === maker)!;
    assert.equal(contact.status, "excluded"); assert.ok(contact.reason);
  }
  for (const count of [0, 2]) {
    const { client, users } = fixture();
    users[maker] = Array.from({ length: count }, (_, i) => ({ ...users[maker][0], systemuserid: i ? actorId : maker }));
    assert.equal((await client.loadOutreach(campaignId)).contacts[0].status, "excluded");
  }
  const { client, users, lists } = fixture();
  users[otherMaker][0].internalemailaddress = "MAKER@example.invalid";
  const state = await client.loadOutreach(campaignId);
  assert.ok(state.contacts.every((row) => row.status === "excluded" && row.reason?.includes("share")));
  assert.ok(lists.some((entry) => entry.select?.includes("internalemailaddress")));
});
test("lookup authorization errors remain visible exceptions and cannot prepare recipient drafts", async () => {
  const { client, store } = fixture();
  const list = store.list;
  store.list = async (table, options) => {
    if (options.select?.includes("internalemailaddress")) throw new Error("No systemuser read");
    return list(table, options);
  };
  const state = await client.loadOutreach(campaignId);
  assert.ok(state.contacts.every((contact) => contact.status === "excluded" && contact.reason?.includes("user-read")));
  assert.throws(() => prepareOutreach(state, [maker], "bcc"), /not a ready/);
});
test("prepare freezes the exact subset, mark records the authenticated actor and readback preserves other marks", async () => {
  const { client, writes, parent } = fixture();
  let state = await client.loadOutreach(campaignId);
  const first = prepareOutreach(state, [otherMaker], "individual");
  state = await client.markOutreach(first, state.etag);
  const prepared = prepareOutreach(state, [maker], "bcc");
  assert.ok(Object.isFrozen(prepared) && Object.isFrozen(prepared.recipients) && Object.isFrozen(prepared.recipients[0]));
  assert.throws(() => prepareOutreach(state, [maker, otherMaker], "individual"), /exactly one/);
  assert.throws(() => prepareOutreach(state, [maker, maker], "bcc"), /Duplicate/);
  assert.throws(() => parsePreparedOutreach({ ...prepared, recipients: [] }), /subset/);
  assert.equal(writes.length, 1, "preparation writes nothing");
  const saved = await client.markOutreach(prepared, state.etag);
  assert.equal(saved.records[maker].actorId, actorId);
  assert.equal(saved.records[maker].email, "maker@example.invalid");
  assert.equal(saved.records[maker].mode, "bcc");
  assert.equal(saved.records[otherMaker].operationId, first.operationId);
  assert.equal(outreachContactStatus(saved.contacts[0], saved.records[maker]), "marked");
  assert.deepEqual(Object.keys(writes[1].changes), ["msftcsa_manualoutreach"]);
  assert.equal(parent.msftcsa_notificationrecipients, undefined);
  assert.equal((await client.markOutreach(prepared, state.etag)).records[maker].recordedAt, saved.records[maker].recordedAt);
  assert.equal(writes.length, 2, "same operation retry is read-only");
});
test("concurrent administrators and stale selections/templates/addresses/cycles cannot overwrite shared JSON", async () => {
  for (const change of ["etag", "address", "cycle", "template", "closed", "historical", "membership", "activation"]) {
    const { client, parent, users, itemRows, writes } = fixture();
    const state = await client.loadOutreach(campaignId), prepared = prepareOutreach(state, [maker], "bcc");
    if (change === "etag") parent["@odata.etag"] = 'W/"9"';
    if (change === "address") users[maker][0].internalemailaddress = "new@example.invalid";
    if (change === "cycle") itemRows[0].msftcsa_cycle++;
    if (change === "template") parent.msftcsa_emailtemplate = JSON.stringify(template());
    if (change === "closed") parent.msftcsa_phase = 937670002;
    if (change === "historical") itemRows[0].msftcsa_iscurrent = false;
    if (change === "membership") itemRows.splice(0, 1);
    if (change === "activation") itemRows[0].msftcsa_campaignphase = 937670002;
    await assert.rejects(() => client.markOutreach(prepared, state.etag), /changed|scope|active/);
    assert.equal(writes.length, 0, change);
  }
});
test("sent status becomes changed for a new cycle or email without erasing the previous mark", async () => {
  const { client, itemRows, users } = fixture();
  let state = await client.loadOutreach(campaignId);
  assert.equal(outreachContactStatus(state.contacts[0], undefined), "not-marked");
  state = await client.markOutreach(prepareOutreach(state, [maker], "individual"), state.etag);
  itemRows[0].msftcsa_cycle++;
  users[maker][0].internalemailaddress = "new@example.invalid";
  const fresh = await client.loadOutreach(campaignId);
  assert.equal(outreachContactStatus(fresh.contacts[0], fresh.records[maker]), "changed");
  assert.equal(fresh.records[maker].recordedAt, state.records[maker].recordedAt);
});
test("conditional failure, uncertain success and dropped write readback never claim an unverified mutation", async () => {
  {
    const { client, store, writes } = fixture();
    const update = store.updateConditional!;
    store.updateConditional = async (...args) => { await update(...args); throw new Error("Synthetic timeout after save"); };
    const state = await client.loadOutreach(campaignId);
    assert.ok((await client.markOutreach(prepareOutreach(state, [maker], "bcc"), state.etag)).records[maker]);
    assert.equal(writes.length, 1);
  }
  for (const failure of [false, true]) {
    const { client, store } = fixture();
    let attempts = 0;
    store.updateConditional = async () => { attempts++; if (failure) throw new Error("Synthetic rejection"); };
    const state = await client.loadOutreach(campaignId);
    await assert.rejects(() => client.markOutreach(prepareOutreach(state, [maker], "bcc"), state.etag), /not confirmed/);
    assert.equal(attempts, 2);
  }
  {
    const { client, store, parent } = fixture();
    let attempts = 0;
    store.updateConditional = async () => { attempts++; parent["@odata.etag"] = 'W/"2"'; throw new Error("412"); };
    const state = await client.loadOutreach(campaignId);
    await assert.rejects(() => client.markOutreach(prepareOutreach(state, [maker], "bcc"), state.etag), /Campaign changed/);
    assert.equal(attempts, 1);
  }
  {
    const { client, store, itemRows } = fixture();
    const update = store.updateConditional!;
    store.updateConditional = async (...args) => { await update(...args); itemRows[0].msftcsa_cycle++; };
    const state = await client.loadOutreach(campaignId);
    await assert.rejects(() => client.markOutreach(prepareOutreach(state, [maker], "bcc"), state.etag), /not verified/);
    const fresh = await client.loadOutreach(campaignId);
    assert.equal(outreachContactStatus(fresh.contacts[0], fresh.records[maker]), "changed");
  }
  {
    const { client, store, writes } = fixture();
    const get = store.get;
    let readbackUnavailable = false;
    store.get = async (...args) => {
      if (readbackUnavailable) { readbackUnavailable = false; throw new Error("Synthetic readback unavailable"); }
      return get(...args);
    };
    const update = store.updateConditional!;
    store.updateConditional = async (...args) => { await update(...args); readbackUnavailable = true; };
    const state = await client.loadOutreach(campaignId), prepared = prepareOutreach(state, [maker], "bcc");
    await assert.rejects(() => client.markOutreach(prepared, state.etag), /readback unavailable/);
    assert.ok((await client.markOutreach(prepared, state.etag)).records[maker]);
    assert.equal(writes.length, 1, "an uncertain successful save is never reissued after verified readback");
  }
});
test("clear removes only the confirmed exact marks and respects stale etags", async () => {
  const { client } = fixture();
  let state = await client.loadOutreach(campaignId);
  state = await client.markOutreach(prepareOutreach(state, [maker, otherMaker], "bcc"), state.etag);
  await assert.rejects(() => client.clearOutreach(campaignId, [maker], 'W/"0"'), /Campaign changed/);
  await assert.rejects(() => client.clearOutreach(campaignId, [maker, maker], state.etag), /Duplicate/);
  const saved = await client.clearOutreach(campaignId, [maker], state.etag);
  assert.equal(saved.records[maker], undefined);
  assert.deepEqual(saved.records[otherMaker], state.records[otherMaker]);
});
test("template saves require new revisions, conditional transport and confirmed readback; existing clients remain compatible", async () => {
  const { client, store, writes, parent } = fixture();
  const state = await client.loadOutreach(campaignId);
  const edited = { ...state.template!, subject: "Updated" };
  await assert.rejects(() => client.saveOutreachTemplate(campaignId, edited, state.etag), /new revision/);
  edited.revision = crypto.randomUUID();
  const saved = await client.saveOutreachTemplate(campaignId, edited, state.etag);
  assert.equal(saved.template?.subject, "Updated");
  assert.deepEqual(Object.keys(writes[0].changes), ["msftcsa_emailtemplate"]);
  assert.equal((await client.saveOutreachTemplate(campaignId, edited, state.etag)).etag, saved.etag);
  assert.equal(writes.length, 1);
  delete store.updateConditional;
  await assert.rejects(() => client.clearOutreach(campaignId, [maker], saved.etag), /cannot preserve conditional/);
  parent["@odata.etag"] = undefined;
  await assert.rejects(() => client.loadOutreach(campaignId), /usable row ETag/);
});
test("maker-role callers cannot read or mutate admin-only outreach", async () => {
  const { client, nonAdmin, writes } = fixture();
  const state = await client.loadOutreach(campaignId), prepared = prepareOutreach(state, [maker], "bcc");
  nonAdmin();
  for (const action of [
    () => client.loadOutreach(campaignId), () => client.markOutreach(prepared, state.etag),
    () => client.clearOutreach(campaignId, [maker], state.etag),
    () => client.saveOutreachTemplate(campaignId, template(), state.etag),
  ]) await assert.rejects(action, /requires an administrator/);
  assert.equal(writes.length, 0);
});
