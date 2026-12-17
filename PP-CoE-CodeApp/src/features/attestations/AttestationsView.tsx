import { Disclosure } from "../../shared/ui/Disclosure";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, ProgressBar, Select,
  Spinner, Tab, TabList, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import { campaignTargetDateStatus, currentRetirementObservation, formatCampaignTargetDate, type AttestationCampaignView, type AttestationItemView } from "@ppcoe/attestation-contract";
import { responseCounts, type AssignmentFilters, type CampaignGroup } from "@ppcoe/attestation-contract/crud";
import { ResourceTable, type ViewColumn } from "../../shared/resource-table";
import { attestationCampaignLink } from "../../shared/attestation";
import { UserChip } from "../../components/UserChip";
import { useUserDisplay } from "../../hooks/useUserDisplay";
import { ErrorPane, LoadingPane } from "../../components/Status";
import { attestation, checkRetirementInventory, friendlyResourceType, loadCampaignRetirements } from "./data";
import { campaignBackendUpgrade } from "./backendCompatibility";
import { CampaignOutreach } from "./CampaignOutreach";
import { CampaignResume } from "./CampaignResume";

const labels = { keep: "Keep", retire: "Retire", "not-mine": "Not mine", pending: "Pending" } as const;
const message = (error: unknown) => error instanceof Error ? error.message :
  error && typeof error === "object" && "message" in error ? String(error.message) : "The attestation request could not be completed.";
type Action = { kind: "reopen"; item: AttestationItemView } | { kind: "close" | "delete"; campaign: AttestationCampaignView };
type Impact = Awaited<ReturnType<typeof attestation.deleteImpact>>;
type TabName = "overview" | "makers" | "resources" | "history";
const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXL, minWidth: 0 },
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  preview: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxWidth: "70ch", color: tokens.colorNeutralForeground2 },
  progress: { minWidth: "180px", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS },
  code: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "360px", overflow: "auto", fontFamily: tokens.fontFamilyMonospace },
});
function outcome(item: AttestationItemView) {
  if (item.choice !== "retire") return "Not applicable";
  const observation = item.isCurrent ? currentRetirementObservation(item) : item.retirementObservation;
  return !observation ? "Not checked" : observation.state === "still-present" ? "Still present" :
    observation.state === "not-found" ? "Not found in latest complete inventory" : "Unable to verify";
}
function MakerOption({ id }: { id: string }) {
  const entry = useUserDisplay(id);
  return <option value={id}>{entry.status === "resolved" ? entry.user.displayName : id}</option>;
}
function capturedScope(campaign: AttestationCampaignView) {
  try {
    const value: unknown = JSON.parse(campaign.scopeJson);
    if (value && typeof value === "object" && "kind" in value) {
      if (value.kind === "all") return "All environments at capture";
      if ("environmentIds" in value && Array.isArray(value.environmentIds)) return `${value.environmentIds.length} selected environments`;
    }
  } catch { /* The original value remains visible in captured provenance. */ }
  return "Captured scope unavailable";
}
function Completion({ groups, campaign }: { groups: CampaignGroup[]; campaign: AttestationCampaignView }) {
  const styles = useStyles(), counts = responseCounts(groups);
  const completePopulation = campaign.populationMode === "app-snapshot" && campaign.phase !== "preparing" &&
    campaign.phase !== "failed" && counts.assigned > 0 && campaign.expectedItems === counts.assigned;
  return <div className={styles.progress}>
    <Text>{counts.answered}/{counts.assigned} answered</Text>
    {completePopulation && <ProgressBar aria-label={`${campaign.title} response completion`}
      value={counts.answered / counts.assigned} />}
    {!completePopulation && <Text>Population not confirmed complete</Text>}
    <Text size={200}>{counts.keep} Keep · {counts.retire} Retire · {counts.notMine} Not mine · {counts.pending} Pending</Text>
  </div>;
}

export function AttestationRoute() {
  const location = useLocation();
  return <AttestationsView key={`${location.pathname}${location.search}`} />;
}

export function AttestationsView() {
  const styles = useStyles(), navigate = useNavigate(), location = useLocation(), params = useParams();
  const selectedId = (params.campaignId ?? new URLSearchParams(location.search).get("campaignId") ?? "").toLowerCase();
  const [campaigns, setCampaigns] = useState<AttestationCampaignView[]>([]);
  const [groups, setGroups] = useState<CampaignGroup[]>([]);
  const [items, setItems] = useState<AttestationItemView[]>([]);
  const [revision, setRevision] = useState(0), [loadedAt, setLoadedAt] = useState("");
  const [countScope, setCountScope] = useState<string>();
  const [campaignSearch, setCampaignSearch] = useState(""), [phaseFilter, setPhaseFilter] = useState(""), [campaignPage, setCampaignPage] = useState(0);
  const [listBusy, setListBusy] = useState(true), [detailBusy, setDetailBusy] = useState(false);
  const [listError, setListError] = useState(""), [detailError, setDetailError] = useState(""), [countError, setCountError] = useState("");
  const [backendUpgrade, setBackendUpgrade] = useState<string | null>(null);
  const [schemaReady, setSchemaReady] = useState(false);
  const [admin, setAdmin] = useState(false), [notice, setNotice] = useState(
    typeof location.state?.attestationNotice === "string" ? location.state.attestationNotice : "",
  ), [linkError, setLinkError] = useState("");
  const [checkError, setCheckError] = useState("");
  const [appUrl, setAppUrl] = useState(import.meta.env.VITE_ATTESTATION_APP_URL ?? ""), [setup, setSetup] = useState(false);
  const [tab, setTab] = useState<TabName>("overview"), [filters, setFilters] = useState<AssignmentFilters>({});
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]), [nextPage, setNextPage] = useState<string>();
  const [action, setAction] = useState<Action>(), [actionError, setActionError] = useState(""), [impact, setImpact] = useState<Impact>();
  const [confirmation, setConfirmation] = useState(""), [writing, setWriting] = useState(false), [checking, setChecking] = useState(false);
  const writeBusy = useRef(false), alive = useRef(true), check = useRef<AbortController | null>(null);
  const groupCache = useRef(new Map<string, { rows: CampaignGroup[]; at: number }>());
  useEffect(() => { alive.current = true; return () => { alive.current = false; check.current?.abort(); }; }, []);
  const selected = campaigns.find((campaign) => campaign.campaignId === selectedId);
  const campaignGroups = useMemo(() => groups.filter((group) => group.campaignId === selectedId), [groups, selectedId]);
  const counts = responseCounts(campaignGroups);
  const filteredCampaigns = useMemo(() => campaigns.filter((campaign) => (!phaseFilter || campaign.phase === phaseFilter) &&
    `${campaign.title} ${campaign.description ?? ""} ${campaign.instructions ?? ""} ${campaign.targetDate ?? ""} ${campaign.scopeJson}`.toLowerCase().includes(campaignSearch.toLowerCase())), [campaigns, phaseFilter, campaignSearch]);
  const campaignPageCount = Math.max(1, Math.ceil(filteredCampaigns.length / 25));
  const campaignIndex = Math.min(campaignPage, campaignPageCount - 1);
  const visibleCampaigns = useMemo(() => filteredCampaigns.slice(campaignIndex * 25, (campaignIndex + 1) * 25), [filteredCampaigns, campaignIndex]);
  const groupKey = JSON.stringify(selectedId ? [selectedId] : visibleCampaigns.map((row) => row.campaignId));
  const countsReady = schemaReady && !listError && countScope === groupKey && !!loadedAt && !countError && !backendUpgrade;
  useEffect(() => {
    let active = true;
    Promise.all([attestation.checkSchema().then(() => attestation.campaigns()), attestation.identity()]).then(([rows, caller]) => {
      if (active) { setCampaigns(rows); setAdmin(caller.canAdminister); setListError(""); setSchemaReady(true); }
    }).catch((error: unknown) => {
      if (active) { setListError(campaignBackendUpgrade(error) ?? message(error)); setSchemaReady(false); }
    })
      .finally(() => { if (active) setListBusy(false); });
    return () => { active = false; };
  }, [revision]);
  useEffect(() => {
    if (!schemaReady) return;
    let active = true, next = 0;
    const groupIds: string[] = JSON.parse(groupKey);
    const results: CampaignGroup[] = [], times: number[] = [];
    async function worker() {
      while (next < groupIds.length && active) {
        const id = groupIds[next++], cached = groupCache.current.get(id);
        const entry = cached && Date.now() - cached.at < 30000 ? cached :
          { rows: await attestation.groups(id), at: Date.now() };
        if (!active) return;
        groupCache.current.set(id, entry); results.push(...entry.rows); times.push(entry.at);
      }
    }
    Promise.all([worker(), worker()]).then(() => {
      if (active) {
        setGroups(results); setLoadedAt(new Date(times.length ? Math.min(...times) : Date.now()).toLocaleString());
        setCountScope(groupKey); setCountError(""); setBackendUpgrade(null);
      }
    }).catch((error: unknown) => {
      if (active) { setCountError(message(error)); setBackendUpgrade(campaignBackendUpgrade(error)); active = false; }
    });
    return () => { active = false; };
  }, [revision, groupKey, schemaReady]);
  const page = pages[pages.length - 1];
  useEffect(() => {
    if (!selectedId || (tab !== "resources" && tab !== "history")) return;
    let active = true;
    const history = tab === "history";
    attestation.itemPage(selectedId, history, page, history ? {} : filters).then((result) => {
      if (active) { setItems(result.rows); setNextPage(result.nextPage); }
    }).catch((error: unknown) => { if (active) setDetailError(message(error)); })
      .finally(() => { if (active) setDetailBusy(false); });
    return () => { active = false; };
  }, [selectedId, tab, filters, page, revision]);
  useEffect(() => {
    if (action?.kind !== "delete") return;
    let active = true;
    attestation.deleteImpact(action.campaign.campaignId).then((value) => { if (active) setImpact(value); })
      .catch((error: unknown) => { if (active) setActionError(message(error)); });
    return () => { active = false; };
  }, [action]);
  function refresh() {
    groupCache.current.clear();
    setSchemaReady(false);
    setListBusy(true); setListError(""); setDetailError(""); setCountError(""); setGroups([]); setCountScope(undefined);
    if (tab === "resources" || tab === "history") { setDetailBusy(true); setItems([]); }
    setRevision((value) => value + 1);
  }
  function showTab(next: TabName) {
    if (next === tab) return;
    check.current?.abort(); setTab(next); setPages([undefined]); setItems([]); setDetailError("");
    setDetailBusy(next === "resources" || next === "history");
  }
  function filter(next: AssignmentFilters) {
    check.current?.abort(); setFilters(next); setPages([undefined]); setNextPage(undefined); setItems([]);
    setDetailBusy(true); setDetailError("");
  }
  function begin(next: Action) {
    setAction(next); setActionError(""); setImpact(undefined); setConfirmation("");
  }
  async function perform() {
    if (!action || writeBusy.current || !countsReady) return;
    if (action.kind === "delete" && (!impact || confirmation !== action.campaign.title)) return;
    writeBusy.current = true; setWriting(true); setActionError("");
    try {
      if (action.kind === "close") {
        await attestation.close(action.campaign.campaignId);
        if (alive.current) setNotice("Campaign closed. Responses are preserved. Retirement checks remain available.");
      } else if (action.kind === "delete" && impact) {
        await attestation.deleteCampaign(action.campaign.campaignId, confirmation, impact.fingerprint);
        if (alive.current) navigate("/attestations", { replace: true, state: {
          attestationNotice: "Campaign and its assignment history are no longer returned by Dataverse. No underlying resources were deleted.",
        } });
      } else if (action.kind === "reopen") {
        await attestation.reopen(action.item.itemId);
        if (alive.current) setNotice("New response cycle created. Previous responses and observations are preserved in History.");
      }
      if (alive.current) { setAction(undefined); refresh(); }
    } catch (error) { if (alive.current) setActionError(message(error)); }
    finally { writeBusy.current = false; if (alive.current) setWriting(false); }
  }
  async function copyLink() {
    setLinkError("");
    try {
      await navigator.clipboard.writeText(attestationCampaignLink(appUrl, selectedId));
      setNotice("Maker link copied. Sign-in and existing permissions are still required.");
    } catch (error) { setLinkError(message(error)); }
  }
  async function recheckDeletion() {
    if (writeBusy.current) return;
    writeBusy.current = true; setWriting(true); setActionError("");
    try {
      const status = await attestation.deletionStatus(selectedId);
      if (!alive.current) return;
      if (status.complete) {
        setAction(undefined); setNotice("Campaign and all its assignment cycles are no longer returned by Dataverse. No underlying resources were deleted.");
        navigate("/attestations", { replace: true, state: {
          attestationNotice: "Campaign and all its assignment cycles are no longer returned by Dataverse. No underlying resources were deleted.",
        } }); refresh();
      } else {
        const text = `Deletion not confirmed: campaign ${status.campaignPresent ? "still present" : "not returned"}, ${status.remainingCycles} remaining assignment cycles. Refresh to recheck. An administrator may need to inspect Dataverse System Jobs for a pending or failed cascade.`;
        setActionError(text); setNotice(text);
      }
    } catch (error) { if (alive.current) { setActionError(message(error)); setNotice(message(error)); } }
    finally { writeBusy.current = false; if (alive.current) setWriting(false); }
  }
  async function reconcile(scope: "campaign" | "page") {
    if (writeBusy.current || check.current || !countsReady) return;
    const controller = new AbortController(); check.current = controller; setChecking(true); setNotice(""); setCheckError("");
    let saved = 0;
    try {
      const subset = scope === "campaign" ? await loadCampaignRetirements(selectedId, controller.signal, (loaded) => {
        if (alive.current) setNotice(`Loading all current Retire assignments: ${loaded} loaded. No resource changes are made.`);
      }) : items.filter((item) => item.isCurrent && item.choice === "retire");
      const observations = await checkRetirementInventory(subset, controller.signal, (checked, total) => {
        if (alive.current) setNotice(`Inventory checks: ${checked}/${total} captured Retire assignments checked.`);
      });
      for (const before of subset) {
        if (controller.signal.aborted) throw new Error("Check cancelled. Already saved observations remain available; refresh to recheck.");
        const observation = observations.get(before.itemId);
        if (!observation) throw new Error("The inventory check did not return every requested observation.");
        const updated = await attestation.recordObservation(before, observation); saved++;
        if (alive.current) setItems((rows) => rows.map((row) => row.itemId === updated.itemId ? updated : row));
        if (alive.current) setNotice(`Saving observations: ${saved}/${subset.length}. Each saved observation is checked against its response revision.`);
      }
      if (controller.signal.aborted) throw new Error("Check cancelled. Already saved observations remain available; refresh to recheck.");
      if (alive.current) {
        setNotice(`${saved} retirement observations saved for ${scope === "campaign" ? "all current Retire assignments in this campaign" : "this loaded server batch"}. Inventory absence is not confirmed deletion.`);
      }
    } catch (error) { if (alive.current) { setCheckError(`${message(error)} ${saved} observations saved before stopping.`); setNotice(""); } }
    finally { check.current = null; if (alive.current) { setChecking(false); if (saved > 0) refresh(); } }
  }
  const campaignColumns: ViewColumn<AttestationCampaignView>[] = [
    { id: "title", label: "Campaign and admin description", width: 320, value: (row) => `${row.title} ${row.description ?? ""} ${row.instructions ?? ""}`,
      render: (row) => <div className={styles.section}><Link href={`#/attestations/${row.campaignId}`}>{row.title}</Link>
        <Text className={styles.preview} size={200}>{row.description ? row.description.slice(0, 180) : "No admin description"}</Text></div> },
    { id: "phase", label: "Phase", kind: "category", value: (row) => row.phase, render: (row) => <Badge>{row.phase}</Badge> },
    { id: "target", label: "Target date", width: 180, kind: "date", value: (row) => row.targetDate ?? "", render: (row) =>
      <div className={styles.section}><Text>{formatCampaignTargetDate(row.targetDate)}</Text>
        {row.phase === "active" && row.targetDate && <Text size={200}>{
          campaignTargetDateStatus(row.targetDate) === "overdue" ? "Past target (advisory)" :
            campaignTargetDateStatus(row.targetDate) === "today" ? "Target is today" :
              campaignTargetDateStatus(row.targetDate) === "due-soon" ? "Due within 7 days" : "Advisory target"
        }</Text>}</div> },
    { id: "scope", label: "Captured scope", width: 260, value: (row) => {
      const captured = groups.filter((group) => group.campaignId === row.campaignId);
      return `${capturedScope(row)}; ${row.populationMode === "query-request" ? "query not executed" : countError ? "counts unavailable" :
        !countsReady ? "counts loading" : `${new Set(captured.map((g) => g.environmentId)).size} captured environments; ${new Set(captured.map((g) => g.ownerId)).size} makers; ${new Set(captured.map((g) => g.resourceType)).size} resource types`}`;
    } },
    { id: "progress", label: "Current response completion", width: 320, value: (row) => countError ? "Unavailable" : responseCounts(groups.filter((g) => g.campaignId === row.campaignId)).answered,
      render: (row) => !countsReady ? <Text>{countError ? "Counts unavailable" : "Loading response counts"}</Text> : <Completion campaign={row} groups={groups.filter((g) => g.campaignId === row.campaignId)} /> },
    { id: "last", label: "Last response", value: (row) => {
      const last = responseCounts(groups.filter((g) => g.campaignId === row.campaignId)).lastResponse;
      return !countsReady ? "Unavailable" : last ? new Date(last).toLocaleString() : "No response";
    } },
    { id: "notification", label: "Maker notification", value: (row) => row.notification?.status ?? "not-requested" },
  ];
  const itemColumns: ViewColumn<AttestationItemView>[] = [
    { id: "resource", label: "Resource", value: (item) => item.resourceName },
    { id: "type", label: "Type", value: (item) => friendlyResourceType(item.resourceType) },
    { id: "environment", label: "Environment", value: (item) => item.environmentName },
    { id: "owner", label: "Captured responsible identity", value: (item) => item.ownerId ?? "Not reported",
      render: (item) => <UserChip id={item.ownerId} /> },
    { id: "response", label: "Response", value: (item) => item.choice ? labels[item.choice] : "Pending" },
    { id: "retirement", label: "Retirement outcome", width: 300, value: (item) => backendUpgrade ? "Backend upgrade required" : outcome(item), render: (item) => {
      if (backendUpgrade) return <Text>Backend upgrade required</Text>;
      const observation = item.isCurrent ? currentRetirementObservation(item) : item.retirementObservation;
      return <div className={styles.section}><Text>{outcome(item)}</Text><Text size={200}>{observation ?
        `${new Date(observation.observedAt).toLocaleString()} · ${observation.source} · ${observation.reason}` : ""}</Text></div>;
    } },
    { id: "cycle", label: "Cycle", value: (item) => item.cycle },
    { id: "comment", label: "Comment", value: (item) => item.comment },
    { id: "submitted", label: "Last response (app recorded)", value: (item) => item.submittedAt ? new Date(item.submittedAt).toLocaleString() : "" },
    ...(tab === "history" ? [] : [{ id: "reopen", label: "Reopen", action: true, value: () => "", render: (item: AttestationItemView) =>
      <Button disabled={!admin || !countsReady || writing || checking || !item.isCurrent || !item.choice || item.campaignPhase !== "active"}
        onClick={() => begin({ kind: "reopen", item })} aria-label={`Reopen ${item.resourceName} cycle ${item.cycle}`}>Reopen review</Button> }]),
  ];
  const makers = [...new Set(campaignGroups.map((group) => group.ownerId))].map((ownerId) => ({
    ownerId, groups: campaignGroups.filter((group) => group.ownerId === ownerId),
  }));
  const makerColumns: ViewColumn<typeof makers[number]>[] = [
    { id: "maker", label: "Captured maker", width: 220, value: (row) => row.ownerId, render: (row) => <UserChip id={row.ownerId} /> },
    { id: "progress", label: "Responses", width: 270, value: (row) => {
      const c = responseCounts(row.groups); return `${c.answered}/${c.assigned} answered; ${c.keep} Keep; ${c.retire} Retire; ${c.notMine} Not mine; ${c.pending} Pending`;
    }, render: (row) => {
      const c = responseCounts(row.groups);
      const status = selected?.populationMode !== "app-snapshot" || selected.phase === "preparing" || selected.phase === "failed" ?
        "Population incomplete" : c.pending === 0 ? "Responses complete; follow-up may remain" : "Awaiting responses";
      return <div className={styles.progress}><Text weight="semibold">{c.answered}/{c.assigned} answered</Text>
        <Text size={200}>{c.keep} Keep · {c.retire} Retire · {c.notMine} Not mine · {c.pending} Pending</Text>
        <Text size={200}>{new Set(row.groups.map((g) => g.environmentId)).size} environments · {status}</Text>
        <Text size={200}>Last response: {c.lastResponse ? new Date(c.lastResponse).toLocaleString() : "Not reported"}</Text></div>;
    } },
    { id: "outcomes", label: "Retirement follow-through", width: 300, value: (row) => {
      const r = responseCounts(row.groups).retirement;
      return `${r.stillPresent} Still present; ${r.notFound} Not found in complete inventory; ${r.unable} Unable to verify; ${r.notChecked} Not checked`;
    }, render: (row) => {
      const c = responseCounts(row.groups), r = c.retirement;
      return c.retire ? <div className={styles.progress}><Text>{r.stillPresent} Still present · {r.notFound} Not found</Text>
        <Text>{r.unable} Unable to verify · {r.notChecked} Not checked</Text><Text size={200}>Of {c.retire} current Retire intentions</Text></div> :
        <Text>No Retire intentions</Text>;
    } },
    { id: "open", label: "Resources", width: 140, action: true, value: () => "", render: (row) => <Button onClick={() => {
      filter({ ownerId: row.ownerId }); showTab("resources");
    }}>View resources</Button> },
  ];
  const breakdowns = [...campaignGroups.reduce((map, group) => {
    const key = JSON.stringify([group.environmentId, group.resourceType, group.choice]);
    const previous = map.get(key);
    map.set(key, previous ? { ...previous, assigned: previous.assigned + group.assigned } : group);
    return map;
  }, new Map<string, CampaignGroup>()).values()];
  const displayedItems = items;
  const disabled = writing || checking;
  return <section className={styles.page} aria-label="Attestation campaigns">
    <header className={styles.section}>
      {selectedId && <div><Button disabled={disabled} onClick={() => navigate("/attestations")}>All campaigns</Button></div>}
      <div className={styles.row}><Text as="h1" size={600} weight="semibold">{selectedId ? selected?.title ?? "Campaign" : "Attestations"}</Text>
        {selected && <Badge>{selected.phase}</Badge>}
        <Button disabled={listBusy || disabled} onClick={refresh}>Refresh</Button>
        {selected && <><Button disabled={disabled || !appUrl.trim()} onClick={() => void copyLink()}>Copy maker link</Button>
          {(!appUrl.trim() || setup) && <Button onClick={() => setSetup(!setup)}>Set up maker link</Button>}
          <Button disabled={!admin || !countsReady || disabled || listBusy || selected.phase === "closed"} onClick={() => begin({ kind: "close", campaign: selected })}>Close campaign</Button>
          <Menu><MenuTrigger disableButtonEnhancement><Button disabled={!admin || !countsReady || disabled}>More</Button></MenuTrigger>
            <MenuPopover><MenuList><MenuItem onClick={() => begin({ kind: "delete", campaign: selected })}>Delete campaign</MenuItem></MenuList></MenuPopover>
          </Menu></>}
      </div>
      {selected ? <><Text weight="semibold">Description (administrators only)</Text><Text className={styles.preview}>{selected.description || "No admin description was provided."}</Text>
        <Text weight="semibold">Maker message</Text><Text className={styles.preview}>{selected.instructions || "No maker message was provided."}</Text>
        <Text>Target date: {formatCampaignTargetDate(selected.targetDate)}. Advisory only; it does not close the campaign or prevent responses.</Text>
        <Text>{capturedScope(selected)} · Captured {selected.capturedAt ? new Date(selected.capturedAt).toLocaleString() : "not yet"}.</Text></> :
        <Text>Manage captured maker reviews. Responses record intentions, not resource changes. No resources are deleted or reassigned.</Text>}
      {setup && <Field label="CMR maker app play URL" hint="Use your configured destination. Links grant no permissions.">
        <Input value={appUrl} onChange={(_, data) => setAppUrl(data.value)} /></Field>}
      {selected && !appUrl.trim() && <Text size={200}>Set up the maker app link to enable Copy maker link. Links do not grant access.</Text>}
      {selected && (!admin || !countsReady || disabled) && <Text size={200}>{
        backendUpgrade ? "Campaign changes require the backend upgrade described below." :
          !admin ? "Campaign changes require administrator access." : disabled ? "Wait for the current campaign operation to finish." :
          "Campaign actions are unavailable until response counts load successfully. Refresh to retry."
      }</Text>}
      {linkError && <ErrorPane title="Maker link not copied" message={linkError} />}
      {checkError && <ErrorPane title="Retirement check stopped" message={checkError} />}
      {selected && <div className={styles.row}><Button disabled={!admin || disabled || !countsReady || counts.retire === 0}
        onClick={() => void reconcile("campaign")}>Check all current Retire assignments</Button>
        {checking && <><Spinner size="small" label="Checking captured resource IDs" /><Button onClick={() => check.current?.abort()}>Cancel check</Button></>}
      </div>}
      {selected && countsReady && counts.retire === 0 && <Text size={200}>No current Retire intentions to check. The retirement check becomes available after a maker chooses Retire.</Text>}
    </header>
    {notice && <Text role="status">{notice}</Text>}
    {(countError || backendUpgrade) && <ErrorPane title={backendUpgrade ? "Campaign backend upgrade required" : "Response totals unavailable"}
      message={backendUpgrade ?? `${countError} No partial totals are shown. Refresh to retry.`} />}
    {listBusy ? <LoadingPane label="Loading attestation campaigns" /> : listError ? <ErrorPane title="Attestations unavailable" message={listError} /> :
      !selectedId ? <>
        <div className={styles.row}><Field label="Search campaigns"><Input value={campaignSearch} onChange={(_, data) => {
          setCampaignSearch(data.value); setCampaignPage(0);
        }} /></Field><Field label="Campaign phase"><Select value={phaseFilter} onChange={(event) => {
          setPhaseFilter(event.target.value); setCampaignPage(0);
        }}><option value="">All phases</option>{["preparing", "active", "closed", "failed"].map((phase) => <option key={phase}>{phase}</option>)}</Select></Field></div>
        <Text size={200}>Current-cycle counts for this campaign page as of {countsReady ? loadedAt : "not loaded"}. Table filters apply to this page; Search campaigns and phase search all campaign headers.</Text>
        <ResourceTable label="Campaigns" columns={campaignColumns} rows={visibleCampaigns} getRowId={(row) => row.campaignId} pageSize={25} exportDisabled />
        {campaignPageCount > 1 && <div className={styles.row}><Button disabled={campaignIndex === 0} onClick={() => setCampaignPage(campaignIndex - 1)}>Previous campaigns</Button>
          <Text>Campaign page {campaignIndex + 1} of {campaignPageCount}</Text>
          <Button disabled={campaignIndex + 1 >= campaignPageCount} onClick={() => setCampaignPage(campaignIndex + 1)}>Next campaigns</Button></div>}
        {!campaigns.length && <Text>No campaigns yet. Create one from a complete Maker Research result.</Text>}</> :
        !selected ? <><Text>Campaign not found. It may have been deleted. Missing parent data alone does not confirm child cleanup.</Text>
          <div><Button disabled={!admin || writing} onClick={() => void recheckDeletion()}>Recheck deletion status</Button></div></> : <>
          {!countsReady && !countError && <LoadingPane label="Loading current response counts" />}
          <TabList selectedValue={tab} onTabSelect={(_, data) => {
            if (data.value === "overview" || data.value === "makers" || data.value === "resources" || data.value === "history") showTab(data.value);
          }}><Tab value="overview">Overview</Tab><Tab value="makers">Makers</Tab><Tab value="resources">Resources</Tab><Tab value="history">History</Tab></TabList>
          {tab === "overview" && <section className={styles.section} aria-label="Campaign overview">
            <CampaignResume key={selected.campaignId} campaign={selected} disabled={!admin || !schemaReady || disabled}
              onBusyChange={setWriting} onResumed={() => {
                setNotice("Original campaign resumed and activation verified. No email was sent."); refresh();
              }} />
            {countsReady && <><Completion groups={campaignGroups} campaign={selected} />
              <Text>Campaign-wide totals as of {loadedAt}. {new Set(campaignGroups.map((g) => g.ownerId)).size} captured responsible identities.</Text>
              <Text>Not mine is answered, not ownership resolved. Retire is answered, not deleted. Maker completion means every current assignment has a response.</Text>
              <CampaignOutreach campaign={selected} makerIds={[...new Set(campaignGroups.map((group) => group.ownerId))]}
                available={countsReady && admin && !disabled} appUrl={appUrl} onRequested={(notification) => {
                  setCampaigns((previous) => previous.map((row) => row.campaignId === selected.campaignId ? { ...row, notification } : row));
                }} />
              <Text as="h2" size={500} weight="semibold">Retirement follow-through</Text>
              <Text>{counts.retire} current Retire intentions: {counts.retirement.stillPresent} Still present, {counts.retirement.notFound} Not found in latest complete inventory,
                {" "}{counts.retirement.unable} Unable to verify, {counts.retirement.notChecked} Not checked. Inventory absence is not confirmed deletion.</Text>
              <div className={styles.row}>{([
                ["still-present", "Still present"], ["not-found", "Not found in inventory"], ["unable", "Unable to verify"], ["not-checked", "Not checked"],
              ] as const).map(([state, label]) => <Button key={state} onClick={() => {
                filter({ choice: "retire", retirementState: state }); showTab("resources");
              }}>{label}</Button>)}</div>
              <ResourceTable label="Environment and resource-type breakdown" rows={breakdowns} columns={[
                { id: "env", label: "Environment", value: (g) => g.environmentName },
                { id: "type", label: "Resource type", value: (g) => friendlyResourceType(g.resourceType) },
                { id: "response", label: "Response", value: (g) => g.choice ? labels[g.choice] : "Pending" },
                { id: "count", label: "Assignments", value: (g) => g.assigned },
                { id: "open", label: "Drill into resources", value: () => "", action: true, render: (g) => <Button onClick={() => {
                  filter({ environmentId: g.environmentId, resourceType: g.resourceType, choice: g.choice ?? "pending" }); showTab("resources");
                }}>View resources</Button> },
              ]} getRowId={(g) => JSON.stringify(g)} pageSize={25} exportDisabled />
            </>}
            <Disclosure summary={"Original query and captured scope"}><pre className={styles.code}>{selected.queryText || "No readable query was archived."}</pre>
              <pre className={styles.code}>{selected.scopeJson}</pre></Disclosure>
          </section>}
          {tab === "makers" && countsReady && <ResourceTable label="Campaign makers" columns={makerColumns} rows={makers} getRowId={(row) => row.ownerId} pageSize={25} exportDisabled />}
          {(tab === "resources" || tab === "history") && <section className={styles.section} aria-label={tab === "history" ? "Previous response cycles" : "Current assignments"}>
            {tab === "resources" ? <>
              <div className={styles.row}><Button disabled={disabled} onClick={() => filter({ choice: "retire" })}>Retire intentions</Button>
                <Button disabled={disabled} onClick={() => filter({})}>Clear filters</Button>
                <Field label="Response"><Select value={filters.choice ?? ""} disabled={disabled} onChange={(event) => {
                  const choice = event.target.value; filter({ ...filters, retirementState: choice === "retire" ? filters.retirementState : undefined,
                    choice: choice === "keep" || choice === "retire" || choice === "not-mine" || choice === "pending" ? choice : undefined });
                }}><option value="">All responses</option>{Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</Select></Field>
                <Field label="Captured maker"><Select value={filters.ownerId ?? ""} disabled={disabled || !countsReady}
                  onChange={(event) => filter({ ...filters, ownerId: event.target.value || undefined })}>
                  <option value="">All makers</option>{makers.map((maker) => <MakerOption key={maker.ownerId} id={maker.ownerId} />)}
                </Select></Field>
                <Field label="Environment"><Select value={filters.environmentId ?? ""} disabled={disabled || !countsReady}
                  onChange={(event) => filter({ ...filters, environmentId: event.target.value || undefined })}>
                  <option value="">All environments</option>{[...new Map(campaignGroups.map((g) => [g.environmentId, g.environmentName])).entries()].map(([id, name]) =>
                    <option key={id} value={id}>{name}</option>)}
                </Select></Field>
                <Field label="Resource type"><Select value={filters.resourceType ?? ""} disabled={disabled || !countsReady}
                  onChange={(event) => filter({ ...filters, resourceType: event.target.value || undefined })}>
                  <option value="">All types</option>{[...new Set(campaignGroups.map((g) => g.resourceType))].map((type) =>
                    <option key={type} value={type}>{friendlyResourceType(type)}</option>)}
                </Select></Field>
                <Field label="Retirement outcome (all matching assignments)"><Select value={filters.retirementState ?? ""} onChange={(event) => {
                  const state = event.target.value;
                  filter({ ...filters, choice: state ? "retire" : filters.choice, retirementState:
                    state === "not-checked" || state === "still-present" || state === "not-found" || state === "unable" ? state : undefined });
                }} disabled={disabled || !countsReady}>
                  <option value="">All outcomes</option>{[
                    ["not-checked", "Not checked"], ["still-present", "Still present"], ["not-found", "Not found in latest complete inventory"], ["unable", "Unable to verify"],
                  ].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select></Field>
              </div>
              <div className={styles.row}>{Object.entries(filters).filter(([, value]) => value).map(([key, value]) => <Badge key={key}>{key}: {key === "resourceType" ? friendlyResourceType(value) : value}</Badge>)}</div>
              <div className={styles.row}><Button disabled={!admin || !countsReady || disabled || detailBusy || !displayedItems.some((item) => item.choice === "retire")}
                onClick={() => void reconcile("page")}>Check loaded batch ({items.filter((item) => item.choice === "retire").length} Retire)</Button>
              </div>
              <Text>The batch action checks current Retire assignments in these loaded server rows (up to 200), narrowed by the filters above. The table's local search and 25-row display pages do not narrow that batch. The header action checks all current Retire assignments across this campaign, ignoring resource filters. Neither reruns the campaign query or deletes resources.</Text>
            </> : <Text>Read-only previous cycles. These responses and observations do not contribute to current completion.</Text>}
            {countsReady && <Text>Campaign-wide: {counts.answered}/{counts.assigned} answered. The loaded server batch has {displayedItems.length} rows; it is not the campaign denominator.</Text>}
            {detailBusy ? <LoadingPane label="Loading assignment page" /> : <>
              {detailError && <ErrorPane title="Campaign details need attention" message={detailError} />}
              <ResourceTable label={tab === "history" ? "Campaign history" : "Campaign resources"} rows={displayedItems} columns={itemColumns} getRowId={(item) => item.itemId} pageSize={25} exportDisabled />
              <div className={styles.row}><Button disabled={disabled || pages.length === 1} onClick={() => {
                setDetailBusy(true); setDetailError(""); setItems([]); setPages((value) => value.slice(0, -1));
              }}>Previous page</Button><Text>Server page {pages.length}</Text><Button disabled={disabled || !nextPage || !!detailError} onClick={() => {
                if (pages.includes(nextPage)) { setDetailError("Dataverse repeated a page. Refresh before continuing."); return; }
                setDetailBusy(true); setDetailError(""); setItems([]); setPages((value) => [...value, nextPage]);
              }}>Next page</Button></div>
            </>}
          </section>}
        </>}
    <Dialog open={!!action} onOpenChange={(_, data) => { if (!data.open && !writing) setAction(undefined); }}>
      <DialogSurface><DialogBody><DialogTitle>{action?.kind === "delete" ? "Delete campaign and response history?" : action?.kind === "reopen" ? "Reopen this resource review?" : "Close this campaign?"}</DialogTitle>
        <DialogContent className={styles.section}>
          {action?.kind === "delete" ? <>
            <Text weight="semibold">{action.campaign.title}</Text><Text>{action.campaign.campaignId}</Text>
            <Text>Phase: {action.campaign.phase}. {action.campaign.phase !== "closed" ? "This campaign is not closed; makers may still be responding." : ""}</Text>
            {impact ? <Text>{impact.assignments} assignment cycles ({impact.current} current), including {impact.responses} responses. All will be removed with this campaign.</Text> : !actionError && <Spinner size="small" label="Reading fresh impact counts across all cycles" />}
            <Text>This irreversibly removes campaign history from the app. It NEVER deletes apps, agents or flows. Platform audit, recycle-bin and retention policies still apply. Concurrent changes or asynchronous cleanup may require a refresh; no atomicity or physical purge is promised.</Text>
            <div className={styles.row}><Button disabled={writing} onClick={() => {
              setImpact(undefined); setActionError(""); setConfirmation(""); setAction({ ...action });
            }}>Refresh impact counts</Button><Button disabled={writing} onClick={() => void recheckDeletion()}>Recheck deletion status</Button></div>
            <Field label="Type the exact campaign name"><Input value={confirmation} disabled={writing} onChange={(_, data) => setConfirmation(data.value)} /></Field>
          </> : <Text>{action?.kind === "reopen" ? `${action.item.resourceName}: create a new cycle for the same captured maker. Preserve the previous response and observation.` :
            "Stop accepting responses. Assignments, responses and retirement checks remain available."}</Text>}
          {actionError && <ErrorPane title="Action not confirmed" message={actionError} />}
          {writing && <Spinner size="small" label="Saving and verifying" />}
        </DialogContent><DialogActions><Button disabled={writing} onClick={() => setAction(undefined)}>Cancel</Button>
          <Button appearance="primary" disabled={writing || !countsReady || (action?.kind === "delete" && (!impact || confirmation !== action.campaign.title))}
            onClick={() => void perform()}>{action?.kind === "delete" ? "Delete campaign and history" : action?.kind === "reopen" ? "Create new cycle" : "Close campaign"}</Button>
        </DialogActions></DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
