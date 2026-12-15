import { useRef, useState } from "react";
import {
  Badge, Button,
  DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle, Field, makeStyles,
  MessageBar, MessageBarBody, OverlayDrawer, Radio, RadioGroup, Spinner, Text, Textarea, tokens,
} from "@fluentui/react-components";
import { Dismiss24Regular } from "@fluentui/react-icons";
import type { AttestationChoice, AttestationItemView, AttestationSubmission } from "@ppcoe/attestation-contract";
import { formatCampaignTargetDate } from "@ppcoe/attestation-contract";
import { ErrorPane } from "../../shared/Status";
import { submitReview } from "./data";
import { ResourceLink } from "./ResourceLink";

const choices: { value: AttestationChoice; label: string; detail: string }[] = [
  { value: "keep", label: "Keep", detail: "This resource is still needed." },
  { value: "retire", label: "Retire", detail: "This resource is a retirement candidate. No automatic changes are made." },
  { value: "not-mine", label: "Not mine", detail: "I am not the right person to attest to this resource." },
];

const useStyles = makeStyles({
  drawer: { maxWidth: "100vw" },
  body: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXL },
  context: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS },
  secondary: { color: tokens.colorNeutralForeground2 },
  instructions: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  form: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL },
  option: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS },
  footer: { display: "flex", justifyContent: "flex-end", gap: tokens.spacingHorizontalS },
  confirmation: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
  comment: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
});

export function ResponseDrawer({ item, onClose, onSaved }: {
  item: AttestationItemView;
  onClose: () => void;
  onSaved: (item: AttestationItemView) => void;
}) {
  const styles = useStyles();
  const [choice, setChoice] = useState<AttestationChoice | null>(item.choice);
  const [comment, setComment] = useState(item.comment);
  const [requestId] = useState(() => crypto.randomUUID());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState<AttestationSubmission | null>(null);
  const submitting = useRef(false);
  const canRespond = item.isCurrent && item.campaignPhase === "active" && !recorded;
  const savedChoice = choices.find((candidate) => candidate.value === item.choice);
  const selectedChoice = choices.find((candidate) => candidate.value === choice);

  async function submit() {
    if (!choice || submitting.current || !canRespond) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const payload: AttestationSubmission = attempt ?? {
        schemaVersion: 1, requestId, itemId: item.itemId, cycle: item.cycle, choice, comment,
      };
      setAttempt(payload);
      const saved = await submitReview(payload);
      onSaved(saved);
      setRecorded(true);
    } catch (error) {
      setError(error);
    } finally {
      submitting.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  return <OverlayDrawer className={styles.drawer} open position="end" size="medium"
      onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
      <DrawerHeader><DrawerHeaderTitle action={<Button appearance="subtle" disabled={busy}
        icon={<Dismiss24Regular />} aria-label="Close resource review" onClick={onClose} />}>
        {item.resourceName}
      </DrawerHeaderTitle></DrawerHeader>
      <DrawerBody className={styles.body}>
        <div className={styles.context}>
          <Text weight="semibold">{item.campaignTitle}</Text>
          <Text className={styles.secondary}>{item.environmentName} &middot; Cycle {item.cycle}</Text>
          <ResourceLink item={item} />
          <Text size={200} className={styles.secondary}>Portal links show the resource now, not a historical snapshot. Access depends on your resource permissions.</Text>
          <Text>Target date: {formatCampaignTargetDate(item.targetDate)}. This is guidance, not a response cutoff.</Text>
          {item.instructions && <><Text weight="semibold">Maker message</Text><Text className={styles.instructions}>{item.instructions}</Text></>}
        </div>
        {recorded && <MessageBar intent="success"><MessageBarBody>Response recorded.</MessageBarBody></MessageBar>}
        {error !== null && <div className={styles.context}>
          <ErrorPane error={error} />
          <Text>Retry sends the same response. To check whether it was already recorded, close this review and refresh the list.</Text>
        </div>}
        {canRespond && confirming ? <section className={styles.confirmation} aria-label="Confirm response">
          <Text as="h3" size={500} weight="semibold">Submit your response?</Text>
          <Text><strong>{selectedChoice?.label}</strong> for <strong>{item.resourceName}</strong>.</Text>
          <Text>You can update your response while this campaign remains open.</Text>
          {choice === "retire" && <Text>No resource will be deleted or changed by this response.</Text>}
          {busy && <Spinner size="small" label="Recording your response..." />}
        </section> : canRespond ? <div className={styles.form}>
          <Field label="What should happen to this resource?" required>
            <RadioGroup value={choice ?? ""} onChange={(_, data) =>
              setChoice(choices.find((candidate) => candidate.value === data.value)?.value ?? null)}>
              {choices.map((candidate) => <Radio key={candidate.value} value={candidate.value} disabled={busy || attempt !== null}
                label={<span className={styles.option}><Text weight="semibold">{candidate.label}</Text>
                  <Text size={200} className={styles.secondary}>{candidate.detail}</Text></span>} />)}
            </RadioGroup>
          </Field>
          <Field label="Comment" hint="Optional. Do not include passwords or sensitive information.">
            <Textarea value={comment} disabled={busy || attempt !== null} maxLength={10000} resize="vertical" rows={5}
              onChange={(_, data) => setComment(data.value)} />
          </Field>
          <Text size={200} className={styles.secondary}>You can update your response while this campaign remains open.</Text>
        </div> : <div className={styles.context}>
          <Text weight="semibold">{savedChoice ? "Recorded response" : "Review unavailable"}</Text>
          {savedChoice ? <>
            <Badge appearance="tint">{savedChoice.label}</Badge>
            {item.submittedAt && <Text className={styles.secondary}>App-recorded response {new Date(item.submittedAt).toLocaleString()}</Text>}
            <Text className={styles.comment}>{item.comment || "No comment provided."}</Text>
          </> : <Text className={styles.secondary}>{!item.isCurrent ? "This is a previous response cycle." :
            item.campaignPhase === "closed" ? "This campaign is closed." : "This campaign is not accepting responses yet."}</Text>}
          {!item.isCurrent && savedChoice && <Text className={styles.secondary}>Previous cycle. Your accepted response is preserved.</Text>}
        </div>}
      </DrawerBody>
      <DrawerFooter className={styles.footer}>
        {canRespond && confirming ? <>
          <Button disabled={busy} onClick={() => setConfirming(false)}>Go back</Button>
          <Button appearance="primary" disabled={busy} onClick={() => void submit()}>Confirm submission</Button>
        </> : <>
        <Button disabled={busy} onClick={onClose}>Close</Button>
        {canRespond && <Button appearance="primary" disabled={!choice || busy} onClick={() => setConfirming(true)}>
          {attempt ? "Retry submission" : "Submit response"}
        </Button>}
        </>}
      </DrawerFooter>
  </OverlayDrawer>;
}
