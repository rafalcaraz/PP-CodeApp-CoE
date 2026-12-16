import { useEffect, useRef, useState } from "react";
import {
  Badge, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface,
  DialogTitle, Field, Input, Select, Spinner, Tab, TabList, Table, TableBody, TableCell,
  TableHeader, TableHeaderCell, TableRow, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import type { JSONContent } from "@tiptap/core";
import { formatCampaignTargetDate, type AttestationCampaignView } from "@ppcoe/attestation-contract";
import {
  buildOutreachEmail, defaultOutreachTemplate, outreachContactStatus, parseOutreachTemplate,
  type PreparedOutreach,
} from "@ppcoe/attestation-contract/outreach";
import { copyEmailContent, copyText } from "../../shared/clipboard";
import { ErrorPane, LoadingPane } from "../../shared/Status";
import { clearOutreach, loadOutreach, markOutreach, saveOutreachTemplate } from "./data";
import { OutreachEditor } from "./OutreachEditor";
import { OutreachEmailPreview } from "./OutreachEmailPreview";

type State = Awaited<ReturnType<typeof loadOutreach>>;
type Form = { subject: string; document: JSONContent; appUrl: string };
type Prepared = { request: PreparedOutreach; email: ReturnType<typeof buildOutreachEmail> };
type Confirmation = "reset" | "discard" | "mark" | "clear";
const PAGE_SIZE = 25;
const formOf = (template: Form): Form => ({ subject: template.subject, document: template.document, appUrl: template.appUrl });
const statusLabels = { "not-marked": "Not marked sent", marked: "Marked sent manually", changed: "Changed since last mark" };
const useStyles = makeStyles({
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0 },
  group: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  fields: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: tokens.spacingHorizontalL,
    "@media (max-width: 700px)": { gridTemplateColumns: "minmax(0, 1fr)" } },
  table: { minWidth: "900px" },
  surface: { overflowX: "auto", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  detail: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS, overflowWrap: "anywhere", maxWidth: "36ch" },
  secondary: { color: tokens.colorNeutralForeground2 },
  note: { maxWidth: "75ch" },
  emailFrame: {
    display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM,
    padding: tokens.spacingHorizontalL, backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium,
    overflowWrap: "anywhere",
  },
});

export function CampaignOutreach({ campaign, onNavigationBlockedChange }: {
  campaign: AttestationCampaignView; onNavigationBlockedChange: (blocked: boolean) => void;
}) {
  const styles = useStyles();
  const [state, setState] = useState<State>(), [loading, setLoading] = useState(true);
  const [form, setForm] = useState<Form>(), [baseline, setBaseline] = useState("");
  const [error, setError] = useState<unknown>(null), [notice, setNotice] = useState("");
  const [selection, setSelection] = useState(new Set<string>());
  const [filter, setFilter] = useState("all"), [page, setPage] = useState(0);
  const [mode, setMode] = useState<"bcc" | "individual">("bcc"), [ownerId, setOwnerId] = useState("");
  const [prepared, setPrepared] = useState<Prepared>(), [confirmation, setConfirmation] = useState<Confirmation>();
  const [writing, setWriting] = useState(false), [copying, setCopying] = useState(false);
  const busy = useRef(false), alive = useRef(true);
  const saveAttempt = useRef<{ template: ReturnType<typeof parseOutreachTemplate>; etag: string } | undefined>(undefined);
  const dirty = !!form && JSON.stringify(form) !== baseline;
  const active = campaign.phase === "active" && state?.phase === "active";
  const blocked = dirty || writing;

  function accept(next: State) {
    setState(next);
    const nextForm = formOf(next.template ?? defaultOutreachTemplate(campaign));
    setForm(nextForm); setBaseline(JSON.stringify(nextForm));
  }
  useEffect(() => {
    alive.current = true;
    let current = true;
    loadOutreach(campaign.campaignId).then((next) => {
      if (current) {
        setState(next);
        const nextForm = formOf(next.template ?? defaultOutreachTemplate(campaign));
        setForm(nextForm); setBaseline(JSON.stringify(nextForm));
      }
    }).catch((failure: unknown) => { if (current) setError(failure); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; alive.current = false; };
  }, [campaign]);
  useEffect(() => {
    onNavigationBlockedChange(blocked);
    return () => onNavigationBlockedChange(false);
  }, [blocked, onNavigationBlockedChange]);
  useEffect(() => {
    if (!blocked) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [blocked]);

  const contacts = state?.contacts ?? [];
  const visible = contacts.filter((contact) => {
    if (filter === "attention") return contact.status !== "ready";
    const status = outreachContactStatus(contact, state?.records[contact.objectId]);
    return filter === "all" || (filter === "not-marked" ? status !== "marked" : status === "marked");
  });
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE)), pageIndex = Math.min(page, pageCount - 1);
  const displayed = visible.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE);
  const ready = contacts.filter((contact) => contact.status === "ready");
  const targets = mode === "individual" ? ready.filter((contact) => contact.objectId === ownerId) :
    ready.filter((contact) => selection.has(contact.objectId));
  const pageReady = displayed.filter((contact) => contact.status === "ready");
  const pageSelected = pageReady.filter((contact) => selection.has(contact.objectId)).length;

  function changed(next: Form) { saveAttempt.current = undefined; setForm(next); setPrepared(undefined); setNotice(""); setError(null); }
  function changeRecipients(next: Set<string>) { setSelection(next); setPrepared(undefined); setNotice(""); }
  async function reload() {
    setState(undefined); setLoading(true); setError(null); setPrepared(undefined); setSelection(new Set());
    try { const next = await loadOutreach(campaign.campaignId); if (alive.current) accept(next); }
    catch (failure) { if (alive.current) setError(failure); }
    finally { if (alive.current) setLoading(false); }
  }
  async function save() {
    if (!state || !form || busy.current) return;
    busy.current = true; setWriting(true); setError(null); setNotice("");
    try {
      const attempt = saveAttempt.current ?? {
        template: parseOutreachTemplate({ ...form, schemaVersion: 1, revision: crypto.randomUUID() }), etag: state.etag,
      };
      saveAttempt.current = attempt;
      const next = await saveOutreachTemplate(campaign.campaignId, attempt.template, attempt.etag);
      if (alive.current) { accept(next); saveAttempt.current = undefined; setPrepared(undefined); setNotice("Shared template saved and verified. No email was sent."); }
    } catch (failure) { if (alive.current) setError(failure); }
    finally { busy.current = false; if (alive.current) setWriting(false); }
  }
  function prepare() {
    if (!state?.template || !targets.length || dirty || !active) return;
    setError(null); setNotice(""); setPrepared(undefined);
    try {
      const template = parseOutreachTemplate(state.template);
      const recipient = mode === "individual" ? targets[0] : null;
      const email = buildOutreachEmail(campaign, template, recipient, state.items);
      const request: PreparedOutreach = {
        campaignId: campaign.campaignId, operationId: crypto.randomUUID(), mode,
        templateRevision: template.revision, recipients: targets.map((contact) => {
          if (!contact.email) throw new Error("A selected maker no longer has a reported email. Refresh outreach.");
          return { objectId: contact.objectId, email: contact.email, fingerprint: contact.fingerprint };
        }),
      };
      setPrepared({ request, email });
    } catch (failure) { setError(failure); }
  }
  async function copy(kind: "formatted" | "plain" | "subject" | "addresses") {
    if (!prepared || copying) return;
    setCopying(true); setError(null); setNotice("");
    try {
      if (kind === "formatted") await copyEmailContent(prepared.email.html, prepared.email.plain);
      else await copyText(kind === "plain" ? prepared.email.plain : kind === "subject" ? prepared.email.subject :
        prepared.request.recipients.map((recipient) => recipient.email).join("; "));
      if (alive.current) setNotice("Copied. Paste into your mail client; nothing was sent or marked sent.");
    } catch (failure) { if (alive.current) setError(failure); }
    finally { if (alive.current) setCopying(false); }
  }
  async function perform() {
    if (!state || !confirmation || busy.current) return;
    if (confirmation === "reset" || confirmation === "discard") {
      const next = confirmation === "reset" ? defaultOutreachTemplate(campaign) : state.template ?? defaultOutreachTemplate(campaign);
      changed({ ...formOf(next), ...(confirmation === "reset" ? { appUrl: form?.appUrl ?? "" } : {}) });
      setConfirmation(undefined); return;
    }
    if (confirmation === "mark" && !prepared) return;
    busy.current = true; setWriting(true); setError(null); setNotice("");
    try {
      const next = confirmation === "mark" && prepared ?
        await markOutreach(prepared.request, state.etag) :
        await clearOutreach(campaign.campaignId, [...selection], state.etag);
      if (alive.current) {
        accept(next); setConfirmation(undefined); setPrepared(undefined);
        setNotice("Manual outreach state saved and verified. This is not a sending or delivery receipt.");
      }
    } catch (failure) { if (alive.current) setError(failure); }
    finally { busy.current = false; if (alive.current) setWriting(false); }
  }

  if (loading) return <LoadingPane />;
  if (!state || !form) return <section className={styles.group}>
    <ErrorPane error={error ?? new Error("Campaign outreach did not load.")} />
    <Button onClick={() => void reload()}>Retry outreach loading</Button>
  </section>;
  return <section className={styles.section} aria-label="Campaign maker outreach">
    <div className={styles.group}>
      <Text as="h2" size={500} weight="semibold">Maker outreach</Text>
      <Text className={styles.note}>Prepare and copy an email, send it in your mail client, then record the makers you contacted.
        This app does not send email or confirm delivery.</Text>
      {!active && <Text>Campaign is {campaign.phase}. Outreach is read-only.</Text>}
      {notice && <Text role="status">{notice}</Text>}
      {error !== null && !confirmation && <ErrorPane error={error} />}
      <div className={styles.row}>
        <Field label="Email outreach filter"><Select value={filter} disabled={writing || copying} onChange={(_, data) => {
          setFilter(data.value); setPage(0); changeRecipients(new Set());
        }}>
          <option value="all">All makers</option><option value="not-marked">Not marked sent or changed</option>
          <option value="marked">Marked sent</option><option value="attention">Needs attention</option>
        </Select></Field>
        <Text>{ready.length} ready contacts; {contacts.length - ready.length} need attention. {selection.size} selected across pages.</Text>
        <Button disabled={blocked || copying} onClick={() => void reload()}>Refresh outreach</Button>
      </div>
      <div className={styles.surface}><Table className={styles.table} aria-label="Campaign outreach recipients">
        <TableHeader><TableRow><TableHeaderCell>
          <Checkbox aria-label="Select ready makers on this page" checked={pageSelected > 0 && pageSelected < pageReady.length ? "mixed" : pageSelected > 0}
            disabled={!active || writing || copying || !pageReady.length} onChange={() => {
              const next = new Set(selection);
              for (const contact of pageReady) { if (pageSelected === pageReady.length) next.delete(contact.objectId); else next.add(contact.objectId); }
              changeRecipients(next);
            }} />
        </TableHeaderCell>{["Maker", "Reported work email (Dataverse)", "Assignments", "Email outreach", "Contact readiness"]
          .map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>{displayed.map((contact) => {
          const record = state.records[contact.objectId], status = outreachContactStatus(contact, record);
          return <TableRow key={contact.objectId}>
            <TableCell><Checkbox aria-label={`Select ${contact.displayName}`} checked={selection.has(contact.objectId)}
              disabled={!active || writing || copying || (contact.status !== "ready" && !record)} onChange={(_, data) => {
                const next = new Set(selection);
                if (data.checked) next.add(contact.objectId); else next.delete(contact.objectId);
                changeRecipients(next);
              }} /></TableCell>
            <TableCell><div className={styles.detail}><Text weight="semibold">{contact.displayName}</Text><Text size={200}>{contact.objectId}</Text></div></TableCell>
            <TableCell className={styles.detail}>{contact.email || "No reported email"}</TableCell>
            <TableCell>{contact.currentCount} current; {contact.pendingCount} pending</TableCell>
            <TableCell><div className={styles.detail}><Badge>{statusLabels[status]}</Badge>
              {record && <Text size={200}>{new Date(record.recordedAt).toLocaleString()} · recorded by {record.actorId}</Text>}
            </div></TableCell>
            <TableCell><div className={styles.detail}><Text>{contact.status}</Text><Text size={200}>{contact.reason}</Text></div></TableCell>
          </TableRow>;
        })}</TableBody>
      </Table></div>
      {!visible.length && <Text>No makers match this filter.</Text>}
      <div className={styles.row}>
        <Button disabled={pageIndex === 0 || writing} onClick={() => setPage(pageIndex - 1)}>Previous makers</Button>
        <Text>Page {pageIndex + 1} of {pageCount}</Text>
        <Button disabled={pageIndex + 1 >= pageCount || writing} onClick={() => setPage(pageIndex + 1)}>Next makers</Button>
        <Button disabled={!active || writing || copying || !visible.some((contact) => contact.status === "ready")}
          onClick={() => changeRecipients(new Set(visible.filter((contact) => contact.status === "ready").map((contact) => contact.objectId)))}>
          Select all matching ready makers
        </Button>
        <Button disabled={writing || !selection.size} onClick={() => changeRecipients(new Set())}>Clear selection</Button>
        <Button disabled={!active || blocked || ![...selection].some((id) => state.records[id])}
          onClick={() => setConfirmation("clear")}>Clear selected sent marks</Button>
      </div>
    </div>
    <section className={styles.group} aria-label="Shared campaign email template">
      <Text as="h3" size={400} weight="semibold">Shared campaign message</Text>
      <div className={styles.fields}>
        <Field label="Email subject"><Input value={form.subject} disabled={!active || writing || copying}
          onChange={(_, data) => changed({ ...form, subject: data.value })} /></Field>
        <Field label="Attestation app link" hint="Paste the CMR app's play link. The prepared email adds this campaign automatically."><Input value={form.appUrl} disabled={!active || writing || copying}
          placeholder="https://play.managedapps.cloud.microsoft/apps/<app-id>"
          onChange={(_, data) => changed({ ...form, appUrl: data.value })} /></Field>
      </div>
      <div className={styles.emailFrame} aria-label="Campaign email structure">
        <Text>Hello,</Text>
        <Text>Please review your assigned resources for {campaign.title}.</Text>
        <Text weight="semibold">Maker Message</Text>
        <OutreachEditor value={form.document} disabled={!active || writing || copying}
          onChange={(document) => changed({ ...form, document })} />
        <Text>Target date: {formatCampaignTargetDate(campaign.targetDate)}. This is guidance, not a response cutoff.</Text>
        <Text>Review and attest: {form.appUrl || "Paste the attestation app link above."}</Text>
        <Text size={200} className={styles.secondary}>The greeting, target date and campaign review link are generated separately.
          Individual emails also include the selected maker&apos;s name and resources. Use Prepare email preview to see the complete email.</Text>
      </div>
      <div className={styles.row}>
        <Button appearance="primary" disabled={!active || writing || copying || (!dirty && !!state.template)} onClick={() => void save()}>Save shared template</Button>
        <Button disabled={!active || writing || copying} onClick={() => setConfirmation("reset")}>Reset to default</Button>
        <Button disabled={!dirty || writing || copying} onClick={() => setConfirmation("discard")}>Discard unsaved edits</Button>
        {dirty && <Text role="status">Unsaved message edits. Save or discard before leaving this campaign.</Text>}
      </div>
    </section>
    <section className={styles.group} aria-label="Prepare manual email">
      <Text as="h3" size={400} weight="semibold">Prepare email</Text>
      <TabList aria-label="Email preparation mode" selectedValue={mode} onTabSelect={(_, data) => {
        setMode(data.value === "individual" ? "individual" : "bcc"); setPrepared(undefined);
      }}>
        <Tab value="bcc" disabled={writing || copying}>BCC message</Tab>
        <Tab value="individual" disabled={writing || copying}>Individual maker</Tab>
      </TabList>
      {mode === "individual" ? <Field label="Individual recipient"><Select value={ownerId} disabled={writing || copying} onChange={(_, data) => {
        setOwnerId(data.value); setPrepared(undefined);
      }}><option value="">Select a ready maker</option>{ready.map((contact) =>
        <option key={contact.objectId} value={contact.objectId}>{contact.displayName} ({contact.email})</option>)}</Select></Field> :
        <Text className={styles.note}>The generic BCC body contains no maker resource lists. Choose recipients above.
          Never reuse an individual draft for multiple makers.</Text>}
      {!state.template && <Text>Save a shared template with the confirmed CMR play URL before preparing an email.</Text>}
      <div className={styles.row}><Button disabled={!active || writing || copying || dirty || !state.template || !targets.length}
        onClick={prepare}>Prepare email preview</Button></div>
      {prepared && <>
        <Text weight="semibold">Subject: {prepared.email.subject}</Text>
        <Text>{prepared.request.recipients.length} confirmed recipient{prepared.request.recipients.length === 1 ? "" : "s"}.
          Copy actions include the complete prepared message.</Text>
        <OutreachEmailPreview html={prepared.email.html} />
        <div className={styles.row}>
          <Button disabled={writing || copying} onClick={() => void copy("subject")}>Copy subject</Button>
          <Button disabled={writing || copying} onClick={() => void copy("formatted")}>Copy formatted email</Button>
          <Button disabled={writing || copying} onClick={() => void copy("plain")}>Copy plain text</Button>
          <Button disabled={writing || copying} onClick={() => void copy("addresses")}>
            {mode === "bcc" ? "Copy BCC addresses" : "Copy recipient address"}</Button>
        </div>
        <Button disabled={!active || blocked || copying} onClick={() => { setError(null); setConfirmation("mark"); }}>
          Mark prepared recipients as sent manually
        </Button>
      </>}
    </section>
    {writing && <Spinner size="small" label="Saving and verifying outreach state" />}
    <Dialog open={!!confirmation} onOpenChange={(_, data) => { if (!data.open && !writing) setConfirmation(undefined); }}>
      <DialogSurface><DialogBody><DialogTitle>{
        confirmation === "mark" ? "Record a manual email send?" : confirmation === "clear" ? "Clear selected manual-send marks?" :
          confirmation === "reset" ? "Reset the shared message?" : "Discard unsaved message edits?"
      }</DialogTitle><DialogContent className={styles.group}>
        {confirmation === "mark" ? <>
          <Text>Confirm that you sent this message outside the app to exactly these {prepared?.request.recipients.length} recipients.
            This saves your statement, not proof of sending, receipt or delivery.</Text>
          <ul>{prepared?.request.recipients.map((recipient) => <li key={recipient.objectId}>{recipient.email}</li>)}</ul>
        </> : confirmation === "clear" ? <Text>Clear latest marks for the {selection.size} selected makers only.
          This does not unsend email. No full correction history is retained.</Text> :
          <Text>{confirmation === "reset" ? "Replace the subject and message with the defaults, keeping the review URL. Save explicitly to share this change." :
            "Return to the last saved template and lose the current unsaved edits."}</Text>}
        {error !== null && <ErrorPane error={error} />}
      </DialogContent><DialogActions>
        <Button disabled={writing} onClick={() => setConfirmation(undefined)}>Cancel</Button>
        <Button appearance="primary" disabled={writing} onClick={() => void perform()}>
          {confirmation === "mark" ? "Confirm manual-send record" : confirmation === "clear" ? "Clear confirmed marks" :
            confirmation === "reset" ? "Reset editor" : "Discard edits"}
        </Button>
      </DialogActions></DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
