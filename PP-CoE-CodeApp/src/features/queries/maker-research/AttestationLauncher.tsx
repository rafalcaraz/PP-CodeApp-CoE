import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Spinner, Text, Textarea, makeStyles, tokens,
} from "@fluentui/react-components";
import { Link } from "react-router-dom";
import type { CampaignSeed } from "@ppcoe/attestation-contract";
import { attestation, attestationTenantId } from "../../../shared/attestation";
import { ErrorPane } from "../../../components/Status";
import { ResourceTable, type ViewColumn } from "../../../shared/resource-table";
import { GUID, normalizeGuid, type ResearchResource } from "./model";
import { resolveMakerIds, type IdentityOutcome } from "./discovery";
import { attestationCandidates, createResearchAttestation, type AttestationSnapshot } from "./attestation";

const useStyles = makeStyles({
  body: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0 },
  surface: { width: "min(960px, calc(100vw - 32px))", maxWidth: "960px" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  fields: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
});
const errorText = (error: unknown) => error instanceof Error ? error.message :
  error && typeof error === "object" && "message" in error ? String(error.message) : "Attestation creation failed.";

export function AttestationLauncher({ snapshot, disabled }: { snapshot: AttestationSnapshot; disabled: boolean }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [results, setResults] = useState(new Map<string, IdentityOutcome>());
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [acceptedExclusions, setAcceptedExclusions] = useState(false);
  const [creating, setCreating] = useState(false);
  const [seed, setSeed] = useState<CampaignSeed>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const generation = useRef(0), busy = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const candidates = useMemo(() => attestationCandidates(snapshot.resources, results), [snapshot.resources, results]);
  const owners = new Set(candidates.eligible.map((resource) => normalizeGuid(resource.ownerId)));
  const columns: ViewColumn<ResearchResource>[] = [
    { id: "resource", label: "Resource", value: (resource) => resource.name },
    { id: "type", label: "Type", value: (resource) => resource.typeLabel },
    { id: "environment", label: "Environment", value: (resource) => resource.environment },
    { id: "owner", label: "Current owner", value: (resource) => {
      const identity = results.get(normalizeGuid(resource.ownerId));
      return identity?.status === "found" ? `${identity.user.displayName} (${identity.user.id})` : resource.ownerId;
    } },
  ];

  async function prepare() {
    if (disabled || busy.current) return;
    const version = ++generation.current;
    setOpen(true); setResolving(true); setResults(new Map()); setSeed(undefined);
    setError(""); setProgress(""); setCampaignId(""); setAcceptedExclusions(false);
    try {
      await resolveMakerIds(snapshot.resources.map((resource) => normalizeGuid(resource.ownerId)).filter((id) => GUID.test(id)),
        (id, outcome) => setResults((previous) => new Map(previous).set(id, outcome)), () => !alive.current || version !== generation.current);
    } finally { if (alive.current && version === generation.current) setResolving(false); }
  }

  function close() {
    if (busy.current) return;
    generation.current++;
    setOpen(false);
  }

  async function create() {
    if (busy.current || resolving || disabled || !title.trim() || !candidates.eligible.length ||
      (candidates.excluded.length > 0 && !acceptedExclusions)) return;
    busy.current = true; setCreating(true); setError("");
    try {
      const request = seed ?? createResearchAttestation(snapshot, candidates.eligible, {
        requestId: crypto.randomUUID(), tenantId: await attestationTenantId(), title, instructions,
      });
      setSeed(request);
      const receipt = await attestation.create(request, (staged, total) => {
        if (alive.current) setProgress(`${staged} of ${total} resource assignments acknowledged. Activation is checked separately.`);
      });
      if (alive.current) { setCampaignId(receipt.campaignId); setProgress("Campaign activated. No email was sent."); }
    } catch (error) {
      if (alive.current) setError(`${errorText(error)} Retry keeps the same request. A preparing campaign may already exist; inspect Attestations before starting another.`);
    } finally {
      busy.current = false;
      if (alive.current) setCreating(false);
    }
  }

  return <>
    <Button disabled={disabled || snapshot.resources.length === 0} onClick={() => void prepare()}>Create attestation</Button>
    <Dialog open={open} onOpenChange={(_, data) => { if (!data.open) close(); }}>
      <DialogSurface className={styles.surface}><DialogBody>
        <DialogTitle>Create maker attestation</DialogTitle>
        <DialogContent className={styles.body}>
          <Text>This creates durable campaign and assignment records, not simulated outreach. No email is sent and no resource is changed.</Text>
          <Text>Only the selected matching resources and their resolved current owners are included. Creators are never substituted. The original query and executed environment scope are archived on the campaign.</Text>
          {error && <ErrorPane title="Campaign not confirmed" message={error} />}
          {resolving ? <Spinner size="small" label="Checking the current owners in this snapshot" /> : <>
            <Text weight="semibold">{candidates.eligible.length} eligible resource assignments to {owners.size} current owners; {candidates.excluded.length} excluded.</Text>
            <Text>Owners still need an enabled Dataverse user, maker permissions and app access. The backend validates assignments before activating the campaign; directory resolution alone does not grant access.</Text>
            <ResourceTable label="Attestation assignments" columns={columns} rows={candidates.eligible}
              getRowId={(resource) => resource.key} pageSize={25} exportDisabled />
            {candidates.excluded.length > 0 && <>
              <details><summary>Review excluded resources ({candidates.excluded.length})</summary>
                <ResourceTable label="Excluded attestation resources" rows={candidates.excluded}
                  getRowId={(row) => row.resource.key} pageSize={25} exportDisabled
                  columns={[
                    { id: "resource", label: "Resource", value: (row) => row.resource.name },
                    { id: "environment", label: "Environment", value: (row) => row.resource.environment },
                    { id: "owner", label: "Reported owner", value: (row) => row.resource.ownerId || "Not reported" },
                    { id: "reason", label: "Reason", value: (row) => row.reason },
                  ]} />
              </details>
              <Checkbox checked={acceptedExclusions} disabled={creating || !!seed}
                label="I reviewed the exclusions and want to create only the eligible subset."
                onChange={(_, data) => setAcceptedExclusions(data.checked === true)} />
            </>}
          </>}
          <div className={styles.fields}>
            <Field label="Campaign title" required><Input value={title} maxLength={200} disabled={creating || !!seed}
              onChange={(_, data) => setTitle(data.value)} /></Field>
            <Field label="Instructions for makers"><Textarea value={instructions} maxLength={20000} resize="vertical"
              disabled={creating || !!seed} onChange={(_, data) => setInstructions(data.value)} /></Field>
          </div>
          {progress && <Text role="status">{progress}</Text>}
          {creating && <Spinner size="small" label="Creating and verifying the campaign" />}
          {campaignId && <Link to={`/attestations?campaignId=${encodeURIComponent(campaignId)}`}>Track this campaign and prepare maker links</Link>}
          {seed && !campaignId && <Text>Closing does not delete any preparing campaign or staged assignments.</Text>}
        </DialogContent>
        <DialogActions><Button disabled={creating} onClick={close}>{campaignId ? "Done" : "Cancel"}</Button>
          {!campaignId && <Button appearance="primary" disabled={disabled || creating || resolving || !title.trim() ||
            candidates.eligible.length === 0 || (candidates.excluded.length > 0 && !acceptedExclusions)}
            onClick={() => void create()}>{seed ? "Retry creation" : "Create campaign and assignments"}</Button>}
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </>;
}
