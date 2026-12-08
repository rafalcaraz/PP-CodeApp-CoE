import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Spinner, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import type { AttestationCampaignView, AttestationItemView } from "@ppcoe/attestation-contract";
import { ResourceTable, type ViewColumn } from "../../shared/resource-table";
import { attestationCampaignLink } from "../../shared/attestation";
import { ErrorPane, LoadingPane } from "../../components/Status";
import { attestation } from "./data";

const labels = { keep: "Keep", retire: "Retire", "not-mine": "Not mine" } as const;
const message = (error: unknown) => error instanceof Error ? error.message :
  error && typeof error === "object" && "message" in error ? String(error.message) : "The attestation request could not be completed.";
type Action = { kind: "reopen"; item: AttestationItemView } | { kind: "close"; campaign: AttestationCampaignView };
const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXL, minWidth: 0 },
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalL },
  url: { maxWidth: "720px" },
  code: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "360px", overflow: "auto", fontFamily: tokens.fontFamilyMonospace },
});

export function AttestationsView() {
  const styles = useStyles();
  const requested = new URLSearchParams(useLocation().search).get("campaignId") ?? "";
  const [campaigns, setCampaigns] = useState<AttestationCampaignView[]>([]);
  const [selectedId, setSelectedId] = useState(requested);
  const [items, setItems] = useState<AttestationItemView[]>([]);
  const [revision, setRevision] = useState(0);
  const [listBusy, setListBusy] = useState(true), [detailBusy, setDetailBusy] = useState(!!requested);
  const [listError, setListError] = useState(""), [detailError, setDetailError] = useState("");
  const [linkError, setLinkError] = useState("");
  const [notice, setNotice] = useState("");
  const [appUrl, setAppUrl] = useState(import.meta.env.VITE_ATTESTATION_APP_URL ?? "");
  const [action, setAction] = useState<Action>(), [actionError, setActionError] = useState("");
  const [writing, setWriting] = useState(false);
  const writeBusy = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const selected = campaigns.find((campaign) => campaign.campaignId === selectedId);

  useEffect(() => {
    let active = true;
    attestation.campaigns().then((rows) => { if (active) setCampaigns(rows); })
      .catch((error: unknown) => { if (active) setListError(message(error)); })
      .finally(() => { if (active) setListBusy(false); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    attestation.track(selectedId).then((rows) => { if (active) setItems(rows); })
      .catch((error: unknown) => { if (active) setDetailError(message(error)); })
      .finally(() => { if (active) setDetailBusy(false); });
    return () => { active = false; };
  }, [selectedId, revision]);

  const counts = useMemo(() => {
    const current = items.filter((item) => item.isCurrent);
    return { current: current.length, pending: current.filter((item) => !item.choice).length,
      keep: current.filter((item) => item.choice === "keep").length,
      retire: current.filter((item) => item.choice === "retire").length,
      notMine: current.filter((item) => item.choice === "not-mine").length };
  }, [items]);
  function refresh() {
    setListBusy(true); setDetailBusy(!!selectedId); setListError(""); setDetailError("");
    setRevision((value) => value + 1);
  }
  function select(id: string) {
    setDetailBusy(true); setDetailError(""); setSelectedId(id); setItems([]); setNotice("");
  }
  async function perform() {
    if (!action || writeBusy.current) return;
    writeBusy.current = true; setWriting(true); setActionError("");
    try {
      if (action.kind === "close") {
        await attestation.close(action.campaign.campaignId);
        if (alive.current) setNotice("Campaign closed. Existing responses are preserved; no further responses can be accepted.");
      } else {
        const receipt = await attestation.reopen(action.item.itemId);
        if (receipt.itemId === action.item.itemId || receipt.cycle !== action.item.cycle + 1) {
          throw new Error("The new response cycle was not confirmed. Refresh before trying again.");
        }
        if (alive.current) setNotice(`Response cycle ${receipt.cycle} created. Previous responses are preserved; no email was sent.`);
      }
      if (alive.current) { setAction(undefined); refresh(); }
    } catch (error) { if (alive.current) setActionError(message(error)); }
    finally { writeBusy.current = false; if (alive.current) setWriting(false); }
  }
  async function copyLink() {
    setLinkError("");
    try {
      const link = attestationCampaignLink(appUrl, selectedId);
      await navigator.clipboard.writeText(link);
      setNotice("Maker link copied. It grants no access; each maker must sign in and can see only their own assignments.");
    } catch (error) { setLinkError(message(error)); }
  }
  const campaignColumns: ViewColumn<AttestationCampaignView>[] = [
    { id: "title", label: "Campaign", value: (campaign) => campaign.title, render: (campaign) =>
      <Button disabled={writing || campaign.campaignId === selectedId} onClick={() => select(campaign.campaignId)}>{campaign.title}</Button> },
    { id: "phase", label: "Phase", value: (campaign) => campaign.phase, render: (campaign) => <Badge>{campaign.phase}</Badge> },
    { id: "count", label: "Expected assignments", value: (campaign) => campaign.expectedItems ?? "Not captured" },
    { id: "mode", label: "Population", value: (campaign) => campaign.populationMode === "query-request" ? "Query request - not executed" : "Captured app snapshot" },
    { id: "created", label: "Created", value: (campaign) => new Date(campaign.createdAt).toLocaleString() },
  ];
  const itemColumns: ViewColumn<AttestationItemView>[] = [
    { id: "resource", label: "Resource", value: (item) => item.resourceName },
    { id: "type", label: "Type", value: (item) => item.resourceType },
    { id: "environment", label: "Environment", value: (item) => item.environmentName },
    { id: "owner", label: "Responsible Entra identity", value: (item) => item.ownerId ?? "Not reported" },
    { id: "cycle", label: "Cycle", value: (item) => `${item.cycle}${item.isCurrent ? " (current)" : " (previous)"}` },
    { id: "response", label: "Response", value: (item) => item.choice ? labels[item.choice] : "No response" },
    { id: "comment", label: "Comment", value: (item) => item.comment },
    { id: "submitted", label: "Submitted", value: (item) => item.submittedAt ? new Date(item.submittedAt).toLocaleString() : "" },
    { id: "reopen", label: "Reopen", action: true, value: () => "", render: (item) =>
      <Button disabled={writing || !item.isCurrent || !item.choice || item.campaignPhase !== "active"} onClick={() => {
        setActionError(""); setAction({ kind: "reopen", item });
      }} aria-label={`Reopen ${item.resourceName} cycle ${item.cycle}`}>Reopen review</Button> },
  ];
  return <section className={styles.page} aria-label="Attestation campaigns">
    <header className={styles.section}>
      <Text as="h1" size={600} weight="semibold">Attestations</Text>
      <Text>Track maker responses from durable campaign snapshots. Keep, Retire and Not mine record decisions; no resource changes or emails are performed.</Text>
      <Text>The MakerAttestation backend must be installed before deploying this app version. Campaign administration requires the Maker Attestation Administrator role or equivalent privileges in the app's Dataverse environment.</Text>
      <div><Button disabled={listBusy || detailBusy || writing} onClick={refresh}>Refresh campaigns</Button></div>
    </header>
    {notice && <Text role="status">{notice}</Text>}
    {listBusy ? <LoadingPane label="Loading attestation campaigns" /> : listError ?
      <ErrorPane title="Attestations unavailable" message={listError} /> :
      <ResourceTable label="Campaigns" columns={campaignColumns} rows={campaigns} getRowId={(campaign) => campaign.campaignId}
        pageSize={25} exportDisabled />}
    {!listBusy && !listError && campaigns.length === 0 && <Text>No campaigns yet. Create one from a complete Maker Research result.</Text>}
    {!listBusy && !listError && selected && <section className={styles.section} aria-label="Campaign tracking">
      <div className={styles.row}><Text as="h2" size={500} weight="semibold">{selected.title}</Text><Badge>{selected.phase}</Badge>
        <Button disabled={writing || detailBusy || selected.phase === "closed"} onClick={() => {
          setActionError(""); setAction({ kind: "close", campaign: selected });
        }}>Close campaign</Button></div>
      <Text>Captured {selected.capturedAt ? new Date(selected.capturedAt).toLocaleString() : "not yet"}.
        Preparing/query-request records are not proof that inventory ran or assignments are complete.</Text>
      <details><summary>Original query and source scope</summary>
        <pre className={styles.code}>{selected.queryText || "No readable query was archived."}</pre>
        <pre className={styles.code}>{selected.scopeJson}</pre>
      </details>
      <Field label="CMR maker app play URL" hint="Use your separately deployed CMR app. The link does not grant app access or Dataverse permissions.">
        <Input className={styles.url} value={appUrl} onChange={(_, data) => setAppUrl(data.value)} />
      </Field>
      <div><Button disabled={!appUrl.trim() || writing} onClick={() => void copyLink()}>Copy maker campaign link</Button></div>
      {linkError && <ErrorPane title="Maker link not copied" message={linkError} />}
      {detailBusy ? <LoadingPane label="Loading assignments and response history" /> : detailError ?
        <ErrorPane title="Campaign details need attention" message={detailError} /> : <>
        <Text weight="semibold">{counts.current} current assignments: {counts.keep} Keep, {counts.retire} Retire, {counts.notMine} Not mine, {counts.pending} without a response.</Text>
        <Text>History below includes {items.length - counts.current} previous cycles. Responses count only once in the current totals.</Text>
        <ResourceTable label="Campaign assignments and history" columns={itemColumns} rows={items}
          getRowId={(item) => item.itemId} pageSize={25} exportDisabled />
      </>}
    </section>}
    <Dialog open={!!action} onOpenChange={(_, data) => { if (!data.open && !writing) setAction(undefined); }}>
      <DialogSurface><DialogBody>
        <DialogTitle>{action?.kind === "reopen" ? "Reopen this resource review?" : "Close this campaign?"}</DialogTitle>
        <DialogContent className={styles.section}>
          <Text>{action?.kind === "reopen" ? `${action.item.resourceName}: create a new response cycle for the same responsible maker. The previous response remains final and preserved.` :
            "Stop accepting responses. All assignments and accepted responses remain available for tracking."}</Text>
          {actionError && <ErrorPane title="Action not confirmed" message={actionError} />}
          {writing && <Spinner size="small" label="Saving and verifying" />}
        </DialogContent>
        <DialogActions><Button disabled={writing} onClick={() => setAction(undefined)}>Cancel</Button>
          <Button appearance="primary" disabled={writing} onClick={() => void perform()}>{action?.kind === "reopen" ? "Create new cycle" : "Close campaign"}</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
