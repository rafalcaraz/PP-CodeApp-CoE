import { Disclosure } from "../../../shared/ui/Disclosure";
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
import { makerContacts, makerRecipients, recipientEmailsText, recipientTableText, type MakerContact } from "../../../data/attestationOutreach";
import { spreadsheetText } from "../../../utils/csv";
import { attestationCreationFailure } from "./attestationErrors";

const useStyles = makeStyles({
  body: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0 },
  surface: { width: "min(960px, calc(100vw - 32px))", maxWidth: "960px" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  fields: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
  failure: { minWidth: 0, flexShrink: 0, overflowWrap: "anywhere" },
  technical: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "240px", overflowY: "auto", margin: 0 },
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
  const [description, setDescription] = useState(""), [targetDate, setTargetDate] = useState("");
  const [acceptedExclusions, setAcceptedExclusions] = useState(false);
  const [creating, setCreating] = useState(false);
  const [seed, setSeed] = useState<CampaignSeed>();
  const [error, setError] = useState("");
  const [errorDetails, setErrorDetails] = useState("");
  const [progress, setProgress] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [copyError, setCopyError] = useState(""), [handoffNotice, setHandoffNotice] = useState("");
  const generation = useRef(0), busy = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const candidates = useMemo(() => attestationCandidates(snapshot.resources, results), [snapshot.resources, results]);
  const owners = new Set(candidates.eligible.map((resource) => normalizeGuid(resource.ownerId)));
  const contacts = makerContacts([...owners].map((objectId) => {
    const outcome = results.get(objectId);
    return { objectId, user: outcome?.status === "found" ? outcome.user : null,
      ...(outcome?.status === "failed" ? { error: outcome.error } : {}) };
  }));
  const recipients = makerRecipients(contacts);
  const contactColumns: ViewColumn<MakerContact>[] = [
    { id: "maker", label: "Resolved maker", value: (row) => row.displayName },
    { id: "email", label: "Reported email", value: (row) => row.email },
    { id: "identity", label: "Entra object ID", width: 300, value: (row) => row.objectId },
    { id: "status", label: "Contact readiness", value: (row) => row.reason || "Ready" },
  ];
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
    setError(""); setErrorDetails(""); setProgress(""); setCampaignId(""); setAcceptedExclusions(false);
    setCopyError(""); setHandoffNotice("");
    try {
      await resolveMakerIds(snapshot.resources.map((resource) => normalizeGuid(resource.ownerId)).filter((id) => GUID.test(id)),
        (id, outcome) => setResults((previous) => new Map(previous).set(id, outcome)), () => !alive.current || version !== generation.current);
    } finally { if (alive.current && version === generation.current) setResolving(false); }
  }

  async function copyHandoff(kind: "emails" | "table" | "excluded") {
    setCopyError("");
    try {
      const cell = (value: string) => spreadsheetText(value.replace(/[\t\r\n]+/g, " "));
      const text = kind === "emails" ? recipientEmailsText(recipients) : kind === "table" ? recipientTableText(recipients) :
        ["Resource\tEnvironment\tReported owner ID\tExclusion reason", ...candidates.excluded.map(({ resource, reason }) =>
          [resource.name, resource.environment, resource.ownerId, reason].map(cell).join("\t"))].join("\r\n");
      await navigator.clipboard.writeText(text);
      setHandoffNotice(kind === "excluded" ? "Excluded-resource handoff copied. These resources have no campaign assignments; no email was sent." :
        `${recipients.length} resolved maker contacts copied for manual outreach. No email was sent.`);
    } catch (failure) { setCopyError(errorText(failure)); }
  }

  function close() {
    if (busy.current) return;
    generation.current++;
    setOpen(false);
  }

  async function create() {
    if (busy.current || resolving || disabled || !title.trim() || !candidates.eligible.length ||
      (candidates.excluded.length > 0 && !acceptedExclusions)) return;
    busy.current = true; setCreating(true); setError(""); setErrorDetails("");
    try {
      const request = seed ?? createResearchAttestation(snapshot, candidates.eligible, {
        requestId: crypto.randomUUID(), tenantId: await attestationTenantId(), title, instructions, description, targetDate: targetDate || null,
      });
      setSeed(request);
      const receipt = await attestation.create(request, (staged, total) => {
        if (alive.current) setProgress(`${staged} of ${total} resource assignments acknowledged. Activation is checked separately.`);
      });
      if (alive.current) { setCampaignId(receipt.campaignId); setProgress("Campaign activated. No email was sent."); }
    } catch (error) {
      if (alive.current) {
        const failure = attestationCreationFailure(error, (id) => {
          const owner = results.get(id);
          return owner?.status === "found" ? owner.user.displayName : undefined;
        });
        setError(failure.message); setErrorDetails(failure.details);
      }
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
          {error && <div className={styles.failure}>
            <ErrorPane title="Campaign not confirmed" message={error} />
            {errorDetails && <Disclosure summary={"Technical details"}><pre className={styles.technical}>{errorDetails}</pre></Disclosure>}
          </div>}
          {resolving ? <Spinner size="small" label="Checking the current owners in this snapshot" /> : <>
            <Text weight="semibold">{candidates.eligible.length} eligible resource assignments to {owners.size} current owners; {candidates.excluded.length} excluded.</Text>
            <Text>Owners still need an enabled Dataverse user, maker permissions and app access. The app resolves ownership and verifies staged rows before activation; directory resolution alone does not grant access.</Text>
            <ResourceTable label="Attestation assignments" columns={columns} rows={candidates.eligible}
              getRowId={(resource) => resource.key} pageSize={25} exportDisabled />
            {candidates.excluded.length > 0 && <>
              <Disclosure summary={<>Review excluded resources ({candidates.excluded.length})</>}>
                <ResourceTable label="Excluded attestation resources" rows={candidates.excluded}
                  getRowId={(row) => row.resource.key} pageSize={25} exportDisabled
                  columns={[
                    { id: "resource", label: "Resource", value: (row) => row.resource.name },
                    { id: "environment", label: "Environment", value: (row) => row.resource.environment },
                    { id: "owner", label: "Reported owner", value: (row) => row.resource.ownerId || "Not reported" },
                    { id: "reason", label: "Reason", value: (row) => row.reason },
                  ]} />
              </Disclosure>
              <Checkbox checked={acceptedExclusions} disabled={creating || !!seed}
                label="I reviewed the exclusions and want to create only the eligible subset."
                onChange={(_, data) => setAcceptedExclusions(data.checked === true)} />
            </>}
          </>}
          <div className={styles.fields}>
            <Field label="Campaign title" required><Input value={title} maxLength={200} disabled={creating || !!seed}
              onChange={(_, data) => setTitle(data.value)} /></Field>
            <Field label="Description (administrators only)" hint="Technical scope and rationale. This is not copied to makers' reviews.">
              <Textarea value={description} maxLength={20000} resize="vertical" disabled={creating || !!seed}
                onChange={(_, data) => setDescription(data.value)} />
            </Field>
            <Field label="Maker message" hint="Explain why this campaign exists and what makers should review. This is visible to makers."><Textarea value={instructions} maxLength={20000} resize="vertical"
              disabled={creating || !!seed} onChange={(_, data) => setInstructions(data.value)} /></Field>
            <Field label="Target date" hint="Optional maker-visible guidance. Passing this date does not close the campaign or block responses.">
              <Input type="date" value={targetDate} disabled={creating || !!seed} onChange={(_, data) => setTargetDate(data.value)} />
            </Field>
          </div>
          {progress && <Text role="status">{progress}</Text>}
          {creating && <Spinner size="small" label="Creating and verifying the campaign" />}
          {campaignId && <section className={styles.fields} aria-label="Maker contact handoff">
            <Text weight="semibold">Next: inform the makers</Text>
            <Text>{recipients.length} maker contacts are ready to copy. {contacts.length - recipients.length} assigned-maker contact cases need review.
              Excluded resources below were not assigned. Missing identities are unresolved, not automatically deleted users.</Text>
            <div className={styles.row}><Button disabled={!recipients.length} onClick={() => void copyHandoff("emails")}>Copy maker email addresses</Button>
              <Button disabled={!recipients.length} onClick={() => void copyHandoff("table")}>Copy maker recipient table</Button>
              <Button disabled={!candidates.excluded.length} onClick={() => void copyHandoff("excluded")}>Copy excluded resources</Button></div>
            {handoffNotice && <Text role="status">{handoffNotice}</Text>}
            {copyError && <ErrorPane title="Maker handoff not copied" message={copyError} />}
            <ResourceTable label="Created campaign maker contacts" columns={contactColumns} rows={contacts}
              getRowId={(row) => row.objectId} pageSize={25} exportDisabled />
            <Link to={`/attestations/${encodeURIComponent(campaignId)}`}>Manage this campaign and prepare maker notifications</Link>
          </section>}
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
