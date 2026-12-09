import { useEffect, useRef, useState } from "react";
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, MessageBar, MessageBarBody, ProgressBar, Radio, RadioGroup, Text, Textarea, makeStyles, tokens,
} from "@fluentui/react-components";
import { formatCampaignTargetDate, type AttestationChoice, type AttestationItemView } from "@ppcoe/attestation-contract";
import type { BulkReviewEntry, BulkReviewProgress, BulkReviewResult } from "@ppcoe/attestation-contract/crud";
import { ErrorPane } from "../../shared/Status";
import { submitReviews } from "./data";
import { choiceLabels } from "./model";

const choices: AttestationChoice[] = ["keep", "retire", "not-mine"];
const useStyles = makeStyles({
  surface: { width: "min(760px, calc(100vw - 32px))", maxWidth: "760px" },
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
  messages: { maxHeight: "220px", overflowY: "auto", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL },
  message: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: tokens.colorNeutralForeground2 },
  failures: { maxHeight: "220px", overflowY: "auto" },
});

export function BulkResponseDialog({ items, initialChoice, onClose, onSaved, onBusyChange }: {
  items: AttestationItemView[]; initialChoice: AttestationChoice;
  onClose: () => void; onSaved: (items: AttestationItemView[]) => void; onBusyChange: (busy: boolean) => void;
}) {
  const styles = useStyles();
  const [choice, setChoice] = useState(initialChoice), [replaceComments, setReplaceComments] = useState(false);
  const [comment, setComment] = useState(""), [attempt, setAttempt] = useState<BulkReviewEntry[]>();
  const [result, setResult] = useState<BulkReviewResult>(), [error, setError] = useState<unknown>(null);
  const [savedItems, setSavedItems] = useState<AttestationItemView[]>([]);
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState<BulkReviewProgress>();
  const controller = useRef<AbortController | null>(null), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; controller.current?.abort(); };
  }, []);
  const contexts = [...new Map(items.map((item) => [JSON.stringify([item.campaignId, item.instructions, item.targetDate]), item])).values()];
  const remaining = items.length - savedItems.length;

  async function submit() {
    if (controller.current || !remaining) return;
    const frozen = attempt ?? items.map((before) => ({
      before,
      submission: { schemaVersion: 1 as const, requestId: crypto.randomUUID(), itemId: before.itemId,
        cycle: before.cycle, choice, comment: replaceComments ? comment : before.comment },
    }));
    setAttempt(frozen); setBusy(true); setError(null); onBusyChange(true);
    const abort = new AbortController(); controller.current = abort;
    const saved = new Map(savedItems.map((item) => [item.itemId, item]));
    try {
      const current = await submitReviews(frozen.filter((entry) => !saved.has(entry.before.itemId)), {
        signal: abort.signal, onProgress: (next) => { if (alive.current) setProgress(next); },
      });
      for (const item of current.saved) saved.set(item.itemId, item);
      if (alive.current) {
        onSaved(current.saved);
        setSavedItems([...saved.values()]);
        setResult({ ...current, saved: [...saved.values()] });
      }
    } catch (failure) { if (alive.current) setError(failure); }
    finally {
      controller.current = null;
      if (alive.current) { setBusy(false); onBusyChange(false); }
    }
  }

  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
    <DialogSurface className={styles.surface}><DialogBody>
      <DialogTitle>Apply a response to {items.length} selected reviews</DialogTitle>
      <DialogContent className={styles.section}>
        <Text>{new Set(items.map((item) => item.campaignId)).size} campaigns · {new Set(items.map((item) => item.environmentId)).size} environments.
          {" "}{items.filter((item) => item.choice !== null).length} selected reviews already have a response.</Text>
        <details open={contexts.length === 1}><summary>Maker messages and target dates</summary>
          <div className={styles.messages}>{contexts.map((item) => <section key={JSON.stringify([item.campaignId, item.instructions, item.targetDate])} className={styles.section}>
            <Text weight="semibold">{item.campaignTitle}</Text>
            <Text>Target date: {formatCampaignTargetDate(item.targetDate)}. Advisory only; it does not prevent a late response.</Text>
            <Text className={styles.message}>{item.instructions || "No maker message was provided."}</Text>
          </section>)}</div>
        </details>
        <Field label="Response for every selected review" required>
          <RadioGroup layout="horizontal" value={choice} onChange={(_, data) => {
            const next = choices.find((value) => value === data.value); if (next) setChoice(next);
          }}>{choices.map((value) => <Radio key={value} value={value} label={choiceLabels[value]} disabled={busy || !!attempt} />)}</RadioGroup>
        </Field>
        <Checkbox checked={replaceComments} disabled={busy || !!attempt} label="Replace the comment on every selected review"
          onChange={(_, data) => setReplaceComments(data.checked === true)} />
        {replaceComments ? <Field label="Shared comment" hint="This replaces existing comments. A blank value clears them. Do not include sensitive information.">
          <Textarea value={comment} disabled={busy || !!attempt} maxLength={10000} resize="vertical" rows={3}
            onChange={(_, data) => setComment(data.value)} /></Field> : <Text>Existing comments are kept unchanged.</Text>}
        <Text>This records responses only. Retire does not delete apps, agents, flows, or review records.
          Changes are sent in native Dataverse batches of up to 50; separate batches can succeed or fail independently.</Text>
        {busy && progress && <div className={styles.section} aria-live="polite">
          <ProgressBar aria-label="Bulk response progress" value={progress.total ? progress.processed / progress.total : 0} />
          <Text>{progress.processed}/{progress.total} processed in this attempt; {progress.saved} confirmed saved.</Text>
        </div>}
        {error !== null && <ErrorPane error={error} />}
        {result && <MessageBar intent={result.failed.length || result.notSent.length ? "warning" : "success"}>
          <MessageBarBody>{result.saved.length}/{items.length} confirmed saved. {result.failed.length} could not be confirmed;
            {" "}{result.notSent.length} not sent.{result.cancelled ? " Cancelled between batches; in-flight writes were rechecked." : ""}</MessageBarBody>
        </MessageBar>}
        {result?.warnings.map((warning) => <Text key={warning} role="status">{warning}</Text>)}
        {!!result?.failed.length && <details><summary>Reviews needing attention ({result.failed.length})</summary>
          <ul className={styles.failures}>{result.failed.map((failure) => <li key={failure.itemId}>
            <strong>{items.find((item) => item.itemId === failure.itemId)?.resourceName ?? failure.itemId}</strong>: {failure.error}
          </li>)}</ul>
        </details>}
        {(error !== null || result?.failed.length || result?.notSent.length) ? <Text>
          Retry rechecks the same frozen response IDs and sends only reviews not already confirmed saved.
          Changed or closed reviews need a refresh instead of an overwrite.
        </Text> : null}
      </DialogContent>
      <DialogActions>{busy ? <Button onClick={() => controller.current?.abort()}>Stop after current batch</Button> : <>
        <Button onClick={onClose}>{remaining ? "Close" : "Done"}</Button>
        {!!remaining && <Button appearance="primary" onClick={() => void submit()}>
          {attempt ? `Retry remaining ${remaining} reviews` : `Apply ${choiceLabels[choice]} to ${items.length} reviews`}
        </Button>}
      </>}</DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>;
}
