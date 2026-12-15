import { useEffect, useRef, useState } from "react";
import { Button, Field, Link, Select, Spinner, Text, makeStyles, tokens } from "@fluentui/react-components";
import type { AttestationCampaignView, CampaignNotificationRecipient } from "@ppcoe/attestation-contract";
import { ErrorPane } from "../../components/Status";
import { copyFormattedEmail } from "../../shared/email-content";
import { loadMakerDraftAssignments, friendlyResourceType } from "./data";
import { buildAttestationEmailDraft } from "./emailDraft";

const PREVIEW_SIZE = 25;
const useStyles = makeStyles({
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  message: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  resources: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, paddingLeft: tokens.spacingHorizontalXL },
  context: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS, overflowWrap: "anywhere" },
  recipient: { minWidth: 0, maxWidth: "100%" },
  select: { maxWidth: "100%" },
});
type Draft = ReturnType<typeof buildAttestationEmailDraft>;
const errorText = (error: unknown) => error instanceof Error ? error.message : "The email draft could not be prepared or copied.";

export function CampaignEmailDraft({ campaign, recipients, appUrl }: {
  campaign: AttestationCampaignView; recipients: CampaignNotificationRecipient[]; appUrl: string;
}) {
  const styles = useStyles();
  const [ownerId, setOwnerId] = useState(recipients[0]?.objectId ?? "");
  const [draft, setDraft] = useState<Draft>(), [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false), [copying, setCopying] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  const alive = useRef(true), copyingRef = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; request.current?.abort(); };
  }, []);
  const recipient = recipients.find((candidate) => candidate.objectId === ownerId);
  async function prepare() {
    if (!recipient || request.current) return;
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setDraft(undefined); setPage(0); setError(""); setNotice("");
    try {
      const items = await loadMakerDraftAssignments(campaign.campaignId, recipient.objectId, controller.signal);
      if (!controller.signal.aborted && alive.current) setDraft(buildAttestationEmailDraft(campaign, recipient, items, appUrl));
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      request.current = null;
      if (alive.current) setLoading(false);
    }
  }
  async function copy(formatted: boolean) {
    if (!draft || copyingRef.current) return;
    copyingRef.current = true; setCopying(true); setError(""); setNotice("");
    try {
      if (formatted) await copyFormattedEmail(draft.html, draft.plain);
      else await navigator.clipboard.writeText(draft.plain);
      if (alive.current) setNotice(`Draft copied with all ${draft.resources.length} resources for this maker. No email was sent.`);
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      copyingRef.current = false;
      if (alive.current) setCopying(false);
    }
  }
  const pageCount = Math.max(1, Math.ceil((draft?.resources.length ?? 0) / PREVIEW_SIZE));
  return <section className={styles.section} aria-label="Attestation email draft">
    <Text as="h3" size={400} weight="semibold">Prepare a maker email</Text>
    <Text>Preview and copy one maker's current captured assignments. This does not send email or record a notification request.</Text>
    <div className={styles.row}>
      <Field className={styles.recipient} label="Draft recipient"><Select className={styles.select} value={ownerId} disabled={loading || copying} onChange={(_, data) => {
        setOwnerId(data.value); setDraft(undefined); setPage(0); setError(""); setNotice("");
      }}>
        {recipients.map((candidate) => <option key={candidate.objectId} value={candidate.objectId}>
          {candidate.displayName} ({candidate.email})
        </option>)}
      </Select></Field>
      <Button disabled={!recipient || loading || copying} onClick={() => void prepare()}>{draft ? "Reload draft" : "Prepare draft"}</Button>
      {loading && <><Spinner size="small" label="Loading all current assignments for this maker" />
        <Button onClick={() => request.current?.abort()}>Cancel draft loading</Button></>}
    </div>
    {error && <ErrorPane title="Email draft needs attention" message={error} />}
    {notice && <Text role="status">{notice}</Text>}
    {draft && recipient && <>
      <Text weight="semibold">To: {recipient.displayName} ({recipient.email})</Text>
      <Text>Subject: {draft.subject}</Text>
      <Text>{draft.greeting}</Text>
      <Text>{draft.introduction}</Text>
      {campaign.instructions && <Text className={styles.message}>{campaign.instructions}</Text>}
      <Text>{draft.target}</Text>
      <Text>{draft.resources.length} current assignments. Preview page {page + 1} of {pageCount}. Both copy actions include every resource, not just this page.</Text>
      <ol className={styles.resources} start={page * PREVIEW_SIZE + 1}>
        {draft.resources.slice(page * PREVIEW_SIZE, (page + 1) * PREVIEW_SIZE).map(({ item, link }) =>
          <li key={item.itemId}><div className={styles.context}>
            <Text weight="semibold">{item.resourceName}</Text>
            <Text>{friendlyResourceType(item.resourceType)} &middot; {item.environmentName}</Text>
            {link.kind === "unavailable" ? <Text>{link.reason}</Text> : <>
              <Link href={link.url} target="_blank" rel="noopener noreferrer"
                aria-label={`${link.label}: ${item.resourceName} in ${item.environmentName} (opens in a new tab)`}>{link.label}</Link>
              {link.kind === "portal" && <Text size={200}>{link.description}</Text>}
            </>}
          </div></li>)}
      </ol>
      {pageCount > 1 && <div className={styles.row}>
        <Button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous draft resources</Button>
        <Button disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>Next draft resources</Button>
      </div>}
      {draft.makerLink ? <Link href={draft.makerLink} target="_blank" rel="noopener noreferrer">Review and attest in CMR</Link> :
        <Text>Review link not configured. Set up the CMR maker link before sending this draft.</Text>}
      <Text size={200}>{draft.note}</Text>
      <div className={styles.row}>
        <Button disabled={copying || loading} onClick={() => void copy(true)}>Copy formatted email</Button>
        <Button disabled={copying || loading} onClick={() => void copy(false)}>Copy plain text</Button>
      </div>
    </>}
  </section>;
}
