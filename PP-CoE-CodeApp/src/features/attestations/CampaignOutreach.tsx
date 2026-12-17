import { useEffect, useRef, useState } from "react";
import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Spinner, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import type { AttestationCampaignView, CampaignNotificationView } from "@ppcoe/attestation-contract";
import {
  makerRecipients, recipientEmailsText, recipientTableText, resolveCampaignMakerContacts, type MakerContact,
} from "../../data/attestationOutreach";
import { attestationCampaignLink } from "../../shared/attestation/links";
import { ResourceTable, type ViewColumn } from "../../shared/resource-table";
import { ErrorPane } from "../../components/Status";
import { attestation } from "./data";
import { CampaignEmailDraft } from "./CampaignEmailDraft";

const useStyles = makeStyles({
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
});
const errorText = (error: unknown) => error instanceof Error ? error.message :
  error && typeof error === "object" && "message" in error ? String(error.message) : "Maker outreach could not be completed.";
type NotificationInput = Parameters<typeof attestation.requestMakerNotification>[0];

export function CampaignOutreach({ campaign, makerIds, available, appUrl, onRequested }: {
  campaign: AttestationCampaignView; makerIds: string[]; available: boolean; appUrl: string;
  onRequested: (notification: CampaignNotificationView) => void;
}) {
  const styles = useStyles();
  const scope = JSON.stringify([campaign.campaignId, [...new Set(makerIds)].sort()]);
  const [contacts, setContacts] = useState<MakerContact[]>([]), [resolvedScope, setResolvedScope] = useState("");
  const [resolving, setResolving] = useState(false), [progress, setProgress] = useState("");
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false), [writing, setWriting] = useState(false);
  const [attempt, setAttempt] = useState<NotificationInput>();
  const lookup = useRef<AbortController | null>(null), busy = useRef(false), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; lookup.current?.abort(); };
  }, []);
  useEffect(() => () => { lookup.current?.abort(); }, [scope]);
  const ready = available && resolvedScope === scope;
  const recipients = ready ? makerRecipients(contacts) : [];
  const notification = campaign.notification;

  async function resolve() {
    if (!available || lookup.current || busy.current) return;
    const controller = new AbortController(); lookup.current = controller;
    setResolving(true); setResolvedScope(""); setError(""); setNotice(""); setAttempt(undefined);
    try {
      const rows = await resolveCampaignMakerContacts(makerIds, { signal: controller.signal,
        onProgress: (completed, total) => { if (alive.current) setProgress(`${completed}/${total} captured maker identities checked`); },
      });
      if (alive.current) { setContacts(rows); setResolvedScope(scope); }
    } catch (failure) { if (alive.current) setError(errorText(failure)); }
    finally { lookup.current = null; if (alive.current) setResolving(false); }
  }
  async function copy(table: boolean) {
    setError("");
    try {
      await navigator.clipboard.writeText(table ? recipientTableText(recipients) : recipientEmailsText(recipients));
      setNotice(`${recipients.length} resolved maker contacts copied. Unresolved, disabled, missing-mail and duplicate-address cases were not included. No email was sent.`);
    } catch (failure) { setError(errorText(failure)); }
  }
  async function request() {
    if (busy.current || !ready || !recipients.length || campaign.phase !== "active") return;
    busy.current = true; setWriting(true); setError(""); setNotice("");
    try {
      const payload = attempt ?? { campaignId: campaign.campaignId, requestId: crypto.randomUUID(), recipients,
        makerLink: appUrl.trim() ? attestationCampaignLink(appUrl, campaign.campaignId) : null };
      setAttempt(payload);
      const saved = await attestation.requestMakerNotification(payload);
      if (alive.current) {
        onRequested(saved); setConfirming(false); setAttempt(undefined);
        setNotice("Notification request recorded (placeholder). This app sent no email. An administrator-owned flow can react to the saved request.");
      }
    } catch (failure) { if (alive.current) setError(errorText(failure)); }
    finally { busy.current = false; if (alive.current) setWriting(false); }
  }
  const columns: ViewColumn<MakerContact>[] = [
    { id: "name", label: "Maker", value: (row) => row.displayName },
    { id: "email", label: "Reported email", value: (row) => row.email },
    { id: "identity", label: "Entra object ID", width: 300, value: (row) => row.objectId },
    { id: "status", label: "Contact status", value: (row) => row.status, render: (row) => <Badge>{row.status}</Badge> },
    { id: "reason", label: "Needs attention", width: 320, value: (row) => row.reason },
  ];
  return <section className={styles.section} aria-label="Maker outreach">
    <Text as="h2" size={500} weight="semibold">Maker outreach</Text>
    <Text>Resolve the captured makers on current assignments, then copy their reported email addresses for manual outreach.
      Lookup misses are unresolved identities, not proof of deleted users. Original creation exclusions are separate from assigned makers.</Text>
    <div className={styles.row}><Badge>{notification?.status ?? "not-requested"}</Badge>
      <Text>{notification?.requestedAt ? `Last notification request: ${new Date(notification.requestedAt).toLocaleString()}.` : "No notification request recorded."} This app does not send email.</Text>
    </div>
    <div className={styles.row}>
      <Button disabled={!available || resolving || writing || !makerIds.length} onClick={() => void resolve()}>Resolve maker contacts</Button>
      {resolving && <><Spinner size="small" label={progress || "Resolving captured makers"} /><Button onClick={() => lookup.current?.abort()}>Cancel lookup</Button></>}
      <Button disabled={!recipients.length || resolving || writing} onClick={() => void copy(false)}>Copy email addresses</Button>
      <Button disabled={!recipients.length || resolving || writing} onClick={() => void copy(true)}>Copy recipient table</Button>
      <Button disabled={!recipients.length || resolving || writing || campaign.phase !== "active"} onClick={() => {
        setError(""); setConfirming(true);
      }}>Notify makers (placeholder)</Button>
    </div>
    <Text size={200}>{!available ? "Contact lookup requires administrator access, loaded response counts and no campaign operation in progress." :
      resolving ? "Contact lookup is in progress. Copying is available after it finishes." :
        !makerIds.length ? "No captured makers are available for contact lookup." :
          !ready ? "Resolve maker contacts to enable copying eligible recipients." :
            !recipients.length ? "No eligible email contacts were resolved. Review the contact statuses before continuing." :
              "Copy eligible contacts for manual outreach, or record a notification request for your own automation."}
      {" "}Recording a notification request does not send email.{campaign.phase !== "active" ? " Notification requests require an active campaign." : ""}
    </Text>
    {notice && <Text role="status">{notice}</Text>}
    {error && !confirming && <ErrorPane title="Maker outreach needs attention" message={error} />}
    {ready && <><Text>{recipients.length} ready contacts; {contacts.length - recipients.length} unresolved, disabled, missing-mail or duplicate-address cases need separate review.
      No UPN fallback or automatic reassignment is used.</Text>
      <ResourceTable label="Campaign maker contacts" columns={columns} rows={contacts} getRowId={(row) => row.objectId} pageSize={25} exportDisabled />
      {recipients.length > 0 && <CampaignEmailDraft
        key={JSON.stringify([scope, campaign.title, campaign.instructions, campaign.targetDate, appUrl, recipients])}
        campaign={campaign} recipients={recipients} appUrl={appUrl} />}
    </>}
    <Dialog open={confirming} onOpenChange={(_, data) => { if (!data.open && !writing) setConfirming(false); }}>
      <DialogSurface><DialogBody><DialogTitle>Record a maker notification request?</DialogTitle>
        <DialogContent className={styles.section}>
          <Text>{campaign.title}: {recipients.length} resolved contacts will be captured. {contacts.length - recipients.length} contact exceptions are excluded.</Text>
          <Text>This is a placeholder: this app sends no email. It saves a separate notification status, request ID, time and recipient snapshot.
            It does not change the campaign's Active/Closed phase.</Text>
          <Text>Your own automation can react to this update and may send email if you configure it. The snapshot contains only maker-facing context;
            the original query and admin description stay on the administrator-only campaign.</Text>
          {notification?.requestId && !attempt && <Text>A previous notification request is recorded. Confirming creates another request, which your own automation may handle again.</Text>}
          {!appUrl.trim() && <Text>No maker link is configured. Whoever handles outreach must provide an appropriate review link.</Text>}
          {error && <ErrorPane title="Notification request not confirmed" message={error} />}
          {writing && <Spinner size="small" label="Recording and verifying request" />}
        </DialogContent>
        <DialogActions><Button disabled={writing} onClick={() => setConfirming(false)}>Cancel</Button>
          <Button appearance="primary" disabled={writing || !ready || !recipients.length} onClick={() => void request()}>
            {attempt ? "Retry same notification request" : "Record notification request — no email from this app"}
          </Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
