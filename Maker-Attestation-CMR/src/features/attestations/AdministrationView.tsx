import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Select, Spinner, Tab, TabList, Table, TableBody, TableCell, TableHeader,
  TableHeaderCell, TableRow, Text, Title1, makeStyles, tokens,
} from "@fluentui/react-components";
import { formatCampaignTargetDate, type AttestationCampaignView, type AttestationItemView } from "@ppcoe/attestation-contract";
import { ErrorPane, LoadingPane } from "../../shared/Status";
import { closeCampaign, loadCampaignItems, loadCampaigns, reopenReview } from "./data";
import { choiceLabels, resourceLabel } from "./model";

const CampaignOutreach = lazy(() => import("./CampaignOutreach").then((module) => ({ default: module.CampaignOutreach })));

type Action = { kind: "close"; campaign: AttestationCampaignView } | { kind: "reopen"; item: AttestationItemView };
const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXL, minWidth: 0 },
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  heading: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: tokens.spacingHorizontalL },
  tools: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: tokens.spacingHorizontalL },
  secondary: { color: tokens.colorNeutralForeground2 },
  surface: { overflowX: "auto", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  table: { minWidth: "1000px" },
  resource: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS },
  wrapped: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", minWidth: "160px", maxWidth: "360px" },
  identity: { overflowWrap: "anywhere", maxWidth: "28ch" },
  code: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "280px", overflow: "auto", fontFamily: tokens.fontFamilyMonospace },
  empty: { padding: tokens.spacingHorizontalXL },
});

export function AdministrationView({ initialCampaignId, onNavigationBlockedChange }: {
  initialCampaignId?: string; onNavigationBlockedChange?: (blocked: boolean) => void;
}) {
  const styles = useStyles();
  const [campaigns, setCampaigns] = useState<AttestationCampaignView[]>([]);
  const [selectedId, setSelectedId] = useState(initialCampaignId ?? "");
  const [items, setItems] = useState<AttestationItemView[]>([]);
  const [revision, setRevision] = useState(0);
  const [workspace, setWorkspace] = useState("responses"), [outreachBlocked, setOutreachBlocked] = useState(false);
  const [listBusy, setListBusy] = useState(true), [detailBusy, setDetailBusy] = useState(true);
  const [listError, setListError] = useState<unknown>(null), [detailError, setDetailError] = useState<unknown>(null);
  const [tab, setTab] = useState("current"), [filter, setFilter] = useState("all"), [search, setSearch] = useState("");
  const [action, setAction] = useState<Action>(), [actionError, setActionError] = useState<unknown>(null);
  const [writing, setWriting] = useState(false), [notice, setNotice] = useState("");
  const busy = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    onNavigationBlockedChange?.(outreachBlocked);
    return () => onNavigationBlockedChange?.(false);
  }, [outreachBlocked, onNavigationBlockedChange]);
  const selected = campaigns.find((campaign) => campaign.campaignId === selectedId);

  useEffect(() => {
    let active = true;
    loadCampaigns().then((rows) => {
      if (!active) return;
      setCampaigns(rows);
      setSelectedId((previous) => previous || rows[0]?.campaignId || "");
    }).catch((error: unknown) => { if (active) setListError(error); })
      .finally(() => { if (active) setListBusy(false); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    loadCampaignItems(selectedId).then((rows) => { if (active) setItems(rows); })
      .catch((error: unknown) => { if (active) setDetailError(error); })
      .finally(() => { if (active) setDetailBusy(false); });
    return () => { active = false; };
  }, [selectedId, revision]);

  const current = items.filter((item) => item.isCurrent);
  const responded = current.filter((item) => item.choice !== null);
  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return items.filter((item) => item.isCurrent === (tab === "current") &&
      (filter === "all" || (filter === "pending" ? item.choice === null : item.choice === filter)) &&
      [item.resourceName, item.resourceId, item.environmentName, item.ownerId ?? "", item.comment]
        .some((value) => value.toLocaleLowerCase().includes(term)));
  }, [items, tab, filter, search]);

  function refresh() {
    setListBusy(true); setDetailBusy(!!selectedId); setListError(null); setDetailError(null);
    setRevision((value) => value + 1);
  }
  async function perform() {
    if (!action || busy.current) return;
    busy.current = true; setWriting(true); setActionError(null);
    try {
      if (action.kind === "close") {
        await closeCampaign(action.campaign.campaignId);
        if (alive.current) setNotice("Campaign closed. Accepted responses and previous cycles are preserved.");
      } else {
        const receipt = await reopenReview(action.item.itemId);
        if (receipt.itemId === action.item.itemId || receipt.cycle !== action.item.cycle + 1) {
          throw new Error("The new response cycle was not confirmed. Refresh before retrying.");
        }
        if (alive.current) setNotice(`Response cycle ${receipt.cycle} created. The previous response is preserved; no email was sent.`);
      }
      if (alive.current) { setAction(undefined); refresh(); }
    } catch (error) { if (alive.current) setActionError(error); }
    finally { busy.current = false; if (alive.current) setWriting(false); }
  }

  return <section className={styles.page} aria-label="Attestation administration">
    <header className={styles.section}>
      <div className={styles.heading}><Title1 as="h1">Attestation administration</Title1>
        <Button disabled={listBusy || writing || outreachBlocked} onClick={refresh}>Refresh campaigns</Button></div>
      <Text className={styles.secondary}>Track who has responded, inspect their decisions and comments, and preserve the history when a review is reopened.</Text>
    </header>
    {notice && <Text role="status">{notice}</Text>}
    {listBusy ? <LoadingPane /> : listError ? <ErrorPane error={listError} /> : campaigns.length === 0 ?
      <Text>No campaigns yet. Create a campaign from a complete Maker Research result in PP CoE.</Text> : <>
      <Field label="Campaign"><Select value={selectedId} disabled={writing || outreachBlocked} onChange={(_, data) => {
        setSelectedId(data.value); setItems([]); setDetailBusy(true); setDetailError(null); setNotice("");
      }}>
        {campaigns.map((campaign) => <option key={campaign.campaignId} value={campaign.campaignId}>
          {campaign.title} ({campaign.phase})
        </option>)}
      </Select></Field>
      {!selected ? <Text>The requested campaign is not available to your account.</Text> : <section className={styles.section} aria-label="Campaign responses">
        <div className={styles.heading}><Text as="h2" size={500} weight="semibold">{selected.title}</Text>
          <div className={styles.tools}><Badge>{selected.phase}</Badge>
            <Button disabled={writing || detailBusy || outreachBlocked || selected.phase === "closed"} onClick={() => {
              setActionError(null); setAction({ kind: "close", campaign: selected });
            }}>Close campaign</Button></div></div>
        <Text className={styles.secondary}>Snapshot captured {selected.capturedAt ? new Date(selected.capturedAt).toLocaleString() : "not yet"}.
          Expected assignments: {selected.expectedItems ?? "not captured"}. Preparing campaigns are not proof that all assignments were created.</Text>
        <Text>Target date: {formatCampaignTargetDate(selected.targetDate)}. Advisory only; it does not close the campaign.</Text>
        {selected.description && <><Text weight="semibold">Description (administrators only)</Text><Text className={styles.wrapped}>{selected.description}</Text></>}
        {selected.instructions && <><Text weight="semibold">Maker message</Text><Text className={styles.wrapped}>{selected.instructions}</Text></>}
        <details><summary>Original query and scope</summary>
          <pre className={styles.code}>{selected.queryText || "No readable query was archived."}</pre>
          <pre className={styles.code}>{selected.scopeJson}</pre>
        </details>
        <TabList aria-label="Campaign workspace" selectedValue={workspace} onTabSelect={(_, data) => setWorkspace(String(data.value))}>
          <Tab value="responses" disabled={outreachBlocked}>Responses</Tab>
          <Tab value="outreach" disabled={outreachBlocked}>Maker outreach</Tab>
        </TabList>
        {workspace === "outreach" ? <Suspense fallback={<LoadingPane />}>
          <CampaignOutreach key={`${selected.campaignId}:${selected.phase}`}
            campaign={selected} onNavigationBlockedChange={setOutreachBlocked} />
        </Suspense> :
          detailBusy ? <LoadingPane /> : detailError ? <ErrorPane error={detailError} /> : <>
          <Text weight="semibold">{responded.length} of {current.length} current assignments have a response; {current.length - responded.length} have no response.</Text>
          <Text>{current.filter((item) => item.choice === "keep").length} Keep, {current.filter((item) => item.choice === "retire").length} Retire, {current.filter((item) => item.choice === "not-mine").length} Not mine. Previous cycles do not inflate these totals.</Text>
          <TabList selectedValue={tab} onTabSelect={(_, data) => setTab(String(data.value))}>
            <Tab value="current">Current responses ({current.length})</Tab>
            <Tab value="history">Previous cycles ({items.length - current.length})</Tab>
          </TabList>
          <div className={styles.tools}>
            <Field label="Response"><Select value={filter} onChange={(_, data) => setFilter(data.value)}>
              <option value="all">All responses</option><option value="pending">No response</option>
              <option value="keep">Keep</option><option value="retire">Retire</option><option value="not-mine">Not mine</option>
            </Select></Field>
            <Input aria-label="Find an assignment" placeholder="Resource, environment, maker ID, or comment"
              value={search} onChange={(_, data) => setSearch(data.value)} />
          </div>
          <div className={styles.surface}>{visible.length ? <Table className={styles.table} aria-label="Campaign response tracking">
            <TableHeader><TableRow>{["Resource", "Environment", "Responsible maker", "Cycle", "Decision", "Comment", "Submitted", "Actions"]
              .map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
            <TableBody>{visible.map((item) => <TableRow key={item.itemId}>
              <TableCell><div className={styles.resource}><Text weight="semibold">{item.resourceName}</Text>
                <Text size={200} className={styles.secondary}>{resourceLabel(item.resourceType)}</Text></div></TableCell>
              <TableCell>{item.environmentName}</TableCell>
              <TableCell className={styles.identity}>{item.ownerId ?? "Not reported"}</TableCell>
              <TableCell>{item.cycle}</TableCell>
              <TableCell><Badge appearance="tint">{item.choice ? choiceLabels[item.choice] : "No response"}</Badge></TableCell>
              <TableCell className={styles.wrapped}>{item.comment || "No comment"}</TableCell>
              <TableCell>{item.submittedAt ? new Date(item.submittedAt).toLocaleString() : "Not submitted"}</TableCell>
              <TableCell><Button disabled={writing || !item.isCurrent || !item.choice || item.campaignPhase !== "active"}
                aria-label={`Reopen ${item.resourceName} cycle ${item.cycle}`} onClick={() => {
                  setActionError(null); setAction({ kind: "reopen", item });
                }}>Reopen review</Button></TableCell>
            </TableRow>)}</TableBody>
          </Table> : <Text className={styles.empty}>No assignments match this view.</Text>}</div>
        </>}
      </section>}
    </>}
    <Dialog open={!!action} onOpenChange={(_, data) => { if (!data.open && !writing) setAction(undefined); }}>
      <DialogSurface><DialogBody><DialogTitle>{action?.kind === "reopen" ? "Reopen this review?" : "Close this campaign?"}</DialogTitle>
        <DialogContent className={styles.section}>
          <Text>{action?.kind === "reopen" ? `${action.item.resourceName}: create a new cycle for the same maker. The previous response remains final and preserved.` :
            "Stop accepting responses. All assignments and accepted responses remain available for tracking."}</Text>
          {actionError !== null && <ErrorPane error={actionError} />}
          {writing && <Spinner size="small" label="Saving and verifying" />}
        </DialogContent>
        <DialogActions><Button disabled={writing} onClick={() => setAction(undefined)}>Cancel</Button>
          <Button appearance="primary" disabled={writing} onClick={() => void perform()}>
            {action?.kind === "reopen" ? "Create new cycle" : "Close campaign"}
          </Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
