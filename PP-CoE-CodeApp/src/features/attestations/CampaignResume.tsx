import { Disclosure } from "../../shared/ui/Disclosure";
import { useEffect, useId, useRef, useState } from "react";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field,
  Spinner, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import { parseCampaignSeed, type AttestationCampaignView, type CampaignSeed } from "@ppcoe/attestation-contract";
import { attestationCreationFailure } from "../../shared/attestation/creationErrors";
import { ErrorPane } from "../../components/Status";
import { attestation } from "./data";

const useStyles = makeStyles({
  body: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  message: { flexShrink: 0, minWidth: 0, overflowWrap: "anywhere" },
  details: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "240px", overflowY: "auto" },
  file: { minWidth: 0, maxWidth: "100%", fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground1 },
});

export function CampaignResume({ campaign, disabled, onBusyChange, onResumed }: {
  campaign: AttestationCampaignView; disabled: boolean; onBusyChange: (busy: boolean) => void; onResumed: () => void;
}) {
  const styles = useStyles();
  const fileId = useId();
  const [open, setOpen] = useState(false), [seed, setSeed] = useState<CampaignSeed>();
  const [reading, setReading] = useState(false), [writing, setWriting] = useState(false);
  const [error, setError] = useState(""), [details, setDetails] = useState(""), [progress, setProgress] = useState("");
  const alive = useRef(true), busy = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (campaign.phase !== "preparing" || campaign.populationMode !== "app-snapshot" || !campaign.expectedItems) return null;
  async function load(file: File | undefined) {
    setSeed(undefined); setError(""); setDetails(""); setProgress("");
    if (!file) return;
    setReading(true);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("The captured request file exceeds the 5 MB recovery limit.");
      const restored = parseCampaignSeed(JSON.parse(await file.text()));
      if (restored.requestId !== campaign.campaignId || restored.resources.length !== campaign.expectedItems) {
        throw new Error("The captured request does not match this campaign identity and expected population.");
      }
      if (alive.current) setSeed(restored);
    } catch (failure) {
      if (alive.current) setError(failure instanceof Error ? failure.message : "The captured request could not be read.");
    } finally { if (alive.current) setReading(false); }
  }
  async function resume() {
    if (!seed || busy.current || disabled || reading) return;
    busy.current = true; setWriting(true); setError(""); setDetails(""); onBusyChange(true);
    try {
      await attestation.create(seed, (done, total) => {
        if (alive.current) setProgress(`${done}/${total} assignment creates acknowledged; activation is verified separately.`);
      }, { resumeOnly: true });
      if (alive.current) { setOpen(false); onResumed(); }
    } catch (failure) {
      if (alive.current) {
        const result = attestationCreationFailure(failure, () => undefined);
        setError(result.message); setDetails(result.details);
      }
    } finally {
      busy.current = false; onBusyChange(false);
      if (alive.current) setWriting(false);
    }
  }
  return <>
    <Button disabled={disabled || writing} onClick={() => {
      setSeed(undefined); setError(""); setDetails(""); setProgress(""); setOpen(true);
    }}>Resume from captured request</Button>
    <Dialog open={open} onOpenChange={(_, data) => { if (!reading && !writing) setOpen(data.open); }}>
      <DialogSurface><DialogBody><DialogTitle>Resume the original Preparing campaign</DialogTitle>
        <DialogContent className={styles.body}>
          <Text>Load the original captured request JSON, not a rerun of its query. Loading and previewing the file do not write records.</Text>
          <Field label={{ children: "Captured request JSON", htmlFor: fileId }}><input id={fileId} className={styles.file}
            type="file" accept=".json,application/json" disabled={reading || writing}
            onChange={(event) => void load(event.target.files?.[0])} /></Field>
          {reading && <Spinner size="small" label="Validating captured request" />}
          {seed && <div className={styles.body} aria-label="Captured request preview">
            <Text weight="semibold">{seed.title}</Text><Text>Original request: {seed.requestId}</Text>
            <Text>{seed.resources.length} captured resources · {new Set(seed.resources.map((row) => row.ownerId)).size} makers · {new Set(seed.resources.map((row) => row.environmentId)).size} environments.</Text>
            <Text>The saved query, scope, capture time, messages and date are retained. The server header and staged rows are rechecked before writes.</Text>
          </div>}
          <Text>Confirming creates only missing assignments on this existing Preparing request, then verifies activation.
            It will not create another campaign, rerun inventory, send email or change underlying resources. Keep this tab open; an in-flight write is not rolled back by navigation.</Text>
          {progress && <Text role="status">{progress}</Text>}
          {error && <div className={styles.message}><ErrorPane title="Recovery not confirmed" message={error} />
            {details && <Disclosure summary={"Technical details"}><pre className={styles.details}>{details}</pre></Disclosure>}</div>}
          {writing && <Spinner size="small" label="Resuming and verifying original campaign" />}
        </DialogContent>
        <DialogActions><Button disabled={reading || writing} onClick={() => setOpen(false)}>Cancel</Button>
          <Button appearance="primary" disabled={!seed || reading || writing || disabled} onClick={() => void resume()}>Resume this original campaign</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </>;
}
