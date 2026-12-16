import { useEffect, useMemo, useState } from "react";
import {
  Badge, Button, Checkbox, Field, Input, Select, makeStyles, Tab, Table, TableBody, TableCell,
  TableHeader, TableHeaderCell, TableRow, TabList, Text, Title1, tokens,
} from "@fluentui/react-components";
import { ArrowClockwise20Regular, Search20Regular } from "@fluentui/react-icons";
import { campaignTargetDateStatus, formatCampaignTargetDate, type AttestationChoice, type AttestationIdentity, type AttestationItemView } from "@ppcoe/attestation-contract";
import { ErrorPane, LoadingPane } from "../../shared/Status";
import { loadReviews } from "./data";
import { ResponseDrawer } from "./ResponseDrawer";
import { ResourceLink } from "./ResourceLink";
import { AdministrationView } from "./AdministrationView";
import { BulkResponseDialog } from "./BulkResponseDialog";
import { campaignFromLocation, choiceLabels, resourceGroup, resourceGroups, resourceLabel } from "./model";
const pending = (item: AttestationItemView) => item.isCurrent && item.choice === null && item.campaignPhase === "active";
const editable = (item: AttestationItemView) => item.isCurrent && item.campaignPhase === "active";
const PAGE_SIZE = 25;

const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXL },
  heading: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: tokens.spacingHorizontalL },
  intro: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS, maxWidth: "70ch" },
  secondary: { color: tokens.colorNeutralForeground2 },
  tools: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
  toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  filters: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: tokens.spacingHorizontalL },
  check: { width: "48px", minWidth: "48px" },
  search: { width: "100%", maxWidth: "440px" },
  surface: {
    backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium, overflowX: "auto",
  },
  table: { minWidth: "640px" },
  resource: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS, paddingBlock: tokens.spacingVerticalS },
  empty: { padding: tokens.spacingHorizontalXXL, display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS },
  status: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: tokens.spacingVerticalXS },
  failure: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: tokens.spacingVerticalM },
});

export function AttestationsView() {
  const styles = useStyles();
  const [selector] = useState(() => {
    try { return { campaignId: campaignFromLocation(window.location) }; }
    catch (error) { return { error }; }
  });
  const [items, setItems] = useState<AttestationItemView[]>([]);
  const [identity, setIdentity] = useState<AttestationIdentity>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState("pending");
  const [workspace, setWorkspace] = useState("administration");
  const [adminNavigationBlocked, setAdminNavigationBlocked] = useState(false);
  const [search, setSearch] = useState("");
  const [resourceFilter, setResourceFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all"), [page, setPage] = useState(0);
  const [selection, setSelection] = useState(new Set<string>());
  const [bulk, setBulk] = useState<{ items: AttestationItemView[]; choice: AttestationChoice }>();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = items.find((item) => item.itemId === selectedId);

  useEffect(() => {
    if (selector.error) return;
    let active = true;
    async function read() {
      try {
        const loaded = await loadReviews(selector.campaignId);
        if (active) { setIdentity(loaded.identity); setItems(loaded.items); }
      } catch (error) {
        if (active) setError(error);
      } finally {
        if (active) setLoading(false);
      }
    }
    void read();
    return () => { active = false; };
  }, [revision, selector]);

  const pendingCount = items.filter(pending).length;
  const historyCount = items.length - pendingCount;
  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return items.filter((item) => (tab === "pending") === pending(item) &&
      (resourceFilter === "all" || resourceGroup(item.resourceType) === resourceFilter) &&
      (dateFilter === "all" || campaignTargetDateStatus(item.targetDate) === dateFilter) &&
      [item.resourceName, item.resourceId, item.environmentName, item.campaignTitle]
        .some((value) => value.toLocaleLowerCase().includes(term)));
  }, [items, tab, search, dateFilter, resourceFilter]);
  const filtering = search.trim() !== "" || dateFilter !== "all" || resourceFilter !== "all";
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE)), pageIndex = Math.min(page, pageCount - 1);
  const displayed = visible.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE);
  const selectable = visible.filter(editable), pageSelectable = displayed.filter(editable);
  const pageSelected = pageSelectable.filter((item) => selection.has(item.itemId)).length;
  const selectedItems = items.filter((item) => selection.has(item.itemId) && editable(item));

  function clearSelection() { setSelection(new Set()); }
  function togglePage() {
    setSelection((previous) => {
      const next = new Set(previous);
      for (const item of pageSelectable) {
        if (pageSelected === pageSelectable.length) next.delete(item.itemId);
        else next.add(item.itemId);
      }
      return next;
    });
  }

  function refresh() {
    setError(null);
    clearSelection();
    setLoading(true);
    setRevision((value) => value + 1);
  }

  if (selector.error) return <ErrorPane error={selector.error} />;
  const administration = identity?.canAdminister === true && workspace === "administration" && !loading && !error;
  return <section className={styles.page} aria-label="Maker attestation workspace">
    {identity?.canAdminister === true && !loading && !error && <TabList aria-label="App experience"
      selectedValue={workspace} onTabSelect={(_, data) => { setWorkspace(String(data.value)); clearSelection(); }}>
      <Tab value="administration" disabled={bulkBusy || adminNavigationBlocked}>Administration</Tab><Tab value="reviews" disabled={bulkBusy || adminNavigationBlocked}>My reviews</Tab>
    </TabList>}
    {administration ? <>
      <Text size={200} className={styles.secondary}>Signed in as {identity.displayName}. Administrator access is verified by Dataverse.</Text>
      <AdministrationView initialCampaignId={selector.campaignId} onNavigationBlockedChange={setAdminNavigationBlocked} />
    </> : <section className={styles.page} aria-label="Your resource reviews">
    <div className={styles.heading}>
      <div className={styles.intro}>
        <Title1 as="h1">Your resource reviews</Title1>
        <Text className={styles.secondary}>Review the resources assigned to you and record whether to keep them, retire them, or flag an ownership issue.</Text>
        {identity && !loading && !error && <Text size={200} className={styles.secondary}>Signed in as {identity.displayName}. Only your assignments are shown.</Text>}
      </div>
      <Button icon={<ArrowClockwise20Regular />} disabled={loading || bulkBusy} onClick={refresh}>Refresh</Button>
    </div>
    {loading ? <LoadingPane /> : error ? <div className={styles.failure}>
      <ErrorPane error={error} /><Button onClick={refresh}>Try again</Button>
    </div> : <>
      <div className={styles.tools}>
        <TabList selectedValue={tab} onTabSelect={(_, data) => { setTab(String(data.value)); setPage(0); clearSelection(); }}>
          <Tab value="pending" disabled={bulkBusy}>To review ({pendingCount})</Tab>
          <Tab value="history" disabled={bulkBusy}>History ({historyCount})</Tab>
        </TabList>
        <div className={styles.filters}>
          <Input className={styles.search} aria-label="Find a resource" placeholder="Find a resource, environment, or campaign"
            disabled={bulkBusy} contentBefore={<Search20Regular />} value={search} onChange={(_, data) => {
              setSearch(data.value); setPage(0); clearSelection();
            }} />
          <Field label="Resource type"><Select value={resourceFilter} disabled={bulkBusy} onChange={(_, data) => {
            setResourceFilter(data.value); setPage(0); clearSelection();
          }}>
            <option value="all">All types</option>
            {Object.entries(resourceGroups).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select></Field>
          <Field label="Target date"><Select value={dateFilter} disabled={bulkBusy} onChange={(_, data) => {
            setDateFilter(data.value); setPage(0); clearSelection();
          }}>
            <option value="all">All target dates</option><option value="overdue">Past target date</option>
            <option value="today">Target is today</option><option value="due-soon">Due in the next 7 days</option>
            <option value="upcoming">Later</option><option value="no-date">No target date</option>
          </Select></Field>
        </div>
        <div className={styles.toolbar}>
          <Text role="status">{selectedItems.length} selected</Text>
          <Button disabled={bulkBusy || !selectable.length || selectedItems.length === selectable.length}
            onClick={() => setSelection(new Set(selectable.map((item) => item.itemId)))}>
            Select all {selectable.length} matching current reviews
          </Button>
          <Button disabled={bulkBusy || !selectedItems.length} onClick={clearSelection}>Clear selection</Button>
          {(["keep", "retire", "not-mine"] as const).map((choice) => <Button key={choice}
            disabled={bulkBusy || !selectedItems.length} appearance={choice === "keep" ? "primary" : "secondary"}
            onClick={() => setBulk({ items: selectedItems, choice })}>Bulk {choiceLabels[choice]}</Button>)}
        </div>
      </div>
      <div className={styles.surface}>
        {visible.length ? <Table className={styles.table} aria-label={tab === "pending" ? "Resources to review" : "Resource review history"}>
          <TableHeader><TableRow>
            <TableHeaderCell className={styles.check}><Checkbox aria-label="Select current page"
              checked={pageSelected === 0 ? false : pageSelected === pageSelectable.length ? true : "mixed"}
              disabled={bulkBusy || !pageSelectable.length} onChange={togglePage} /></TableHeaderCell>
            <TableHeaderCell>Resource</TableHeaderCell><TableHeaderCell>Environment</TableHeaderCell>
            <TableHeaderCell>Target date</TableHeaderCell><TableHeaderCell>Response</TableHeaderCell><TableHeaderCell>Review</TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>{displayed.map((item) => <TableRow key={item.itemId}>
            <TableCell className={styles.check}><Checkbox aria-label={`Select ${item.resourceName} in ${item.environmentName}, cycle ${item.cycle}`}
              checked={selection.has(item.itemId)} disabled={bulkBusy || !editable(item)} onChange={(_, data) => {
                setSelection((previous) => {
                  const next = new Set(previous); if (data.checked === true) next.add(item.itemId); else next.delete(item.itemId); return next;
                });
              }} /></TableCell>
            <TableCell><div className={styles.resource}>
              <Text weight="semibold">{item.resourceName}</Text>
              <Text size={200} className={styles.secondary}>{resourceLabel(item.resourceType)} &middot; {item.campaignTitle}</Text>
              <ResourceLink item={item} />
            </div></TableCell>
            <TableCell>{item.environmentName}</TableCell>
            <TableCell><div className={styles.status}><Text>{formatCampaignTargetDate(item.targetDate)}</Text>
              {pending(item) && item.targetDate && <Text size={200} className={styles.secondary}>{
                campaignTargetDateStatus(item.targetDate) === "overdue" ? "Past target — response still welcome" :
                  campaignTargetDateStatus(item.targetDate) === "today" ? "Target is today" :
                    campaignTargetDateStatus(item.targetDate) === "due-soon" ? "Due within 7 days" : "Advisory target"
              }</Text>}</div></TableCell>
            <TableCell><div className={styles.status}>
              <Badge appearance="tint" color={item.choice === "keep" ? "success" : item.choice === "retire" ? "warning" : "informative"}>
                {item.choice ? choiceLabels[item.choice] : pending(item) ? "Awaiting response" :
                  item.campaignPhase === "closed" ? "Campaign closed" : "Not active"}
              </Badge>
              {!item.isCurrent && <Text size={200} className={styles.secondary}>Previous cycle {item.cycle}</Text>}
            </div></TableCell>
            <TableCell><Button appearance={pending(item) ? "primary" : "secondary"} disabled={bulkBusy}
              aria-label={`${pending(item) ? "Review" : "View"} ${item.resourceName}`}
              onClick={() => setSelectedId(item.itemId)}>{pending(item) ? "Review" : "View response"}</Button></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <div className={styles.empty}>
          <Text weight="semibold">{filtering ? "No matching resources" :
            items.length === 0 ? "No resource reviews assigned" : tab === "pending" ? "You are up to date" : "No review history yet"}</Text>
          <Text className={styles.secondary}>{filtering ? "Try another resource type or target date, or change your search." :
            items.length === 0 ? "Only reviews assigned to your signed-in account appear here." :
              tab === "pending" ? "There are no active resources awaiting your response." : "Submitted responses and previous cycles will appear here."}</Text>
        </div>}
      </div>
      {visible.length > 0 && <div className={styles.toolbar}>
        <Text>{visible.length} matching reviews · Page {pageIndex + 1} of {pageCount}. Selection is retained across pages.</Text>
        <Button disabled={bulkBusy || pageIndex === 0} onClick={() => setPage(pageIndex - 1)}>Previous page</Button>
        <Button disabled={bulkBusy || pageIndex + 1 >= pageCount} onClick={() => setPage(pageIndex + 1)}>Next page</Button>
      </div>}
      <Text size={200} className={styles.secondary}>Open a recorded response to update it while the campaign is open. Choosing Retire does not delete or change a resource.</Text>
    </>}
    {selected && <ResponseDrawer key={selected.itemId} item={selected} onClose={() => setSelectedId(null)}
      onSaved={(saved) => {
        setItems((previous) => previous.map((item) => item.itemId === saved.itemId ? saved : item));
        setSelection((previous) => new Set([...previous].filter((id) => id !== saved.itemId)));
      }} />}
    {bulk && <BulkResponseDialog items={bulk.items} initialChoice={bulk.choice} onBusyChange={setBulkBusy}
      onClose={() => setBulk(undefined)} onSaved={(saved) => {
        const byId = new Map(saved.map((item) => [item.itemId, item]));
        setItems((previous) => previous.map((item) => byId.get(item.itemId) ?? item));
        setSelection((previous) => new Set([...previous].filter((id) => !byId.has(id))));
      }} />}
    </section>}
  </section>;
}
