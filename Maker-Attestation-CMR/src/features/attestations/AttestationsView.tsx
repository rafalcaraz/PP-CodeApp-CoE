import { useEffect, useMemo, useState } from "react";
import {
  Badge, Button, Input, makeStyles, Tab, Table, TableBody, TableCell,
  TableHeader, TableHeaderCell, TableRow, TabList, Text, Title1, tokens,
} from "@fluentui/react-components";
import { ArrowClockwise20Regular, Search20Regular } from "@fluentui/react-icons";
import type { AttestationIdentity, AttestationItemView } from "@ppcoe/attestation-contract";
import { ErrorPane, LoadingPane } from "../../shared/Status";
import { loadReviews } from "./data";
import { ResponseDrawer } from "./ResponseDrawer";
import { AdministrationView } from "./AdministrationView";
import { campaignFromLocation, choiceLabels, resourceLabel } from "./model";
const pending = (item: AttestationItemView) => item.isCurrent && item.choice === null && item.campaignPhase === "active";

const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXL },
  heading: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: tokens.spacingHorizontalL },
  intro: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS, maxWidth: "70ch" },
  secondary: { color: tokens.colorNeutralForeground2 },
  tools: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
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
  const [search, setSearch] = useState("");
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
      [item.resourceName, item.resourceId, item.environmentName, item.campaignTitle]
        .some((value) => value.toLocaleLowerCase().includes(term)));
  }, [items, tab, search]);

  function refresh() {
    setError(null);
    setLoading(true);
    setRevision((value) => value + 1);
  }

  if (selector.error) return <ErrorPane error={selector.error} />;
  const administration = identity?.canAdminister === true && workspace === "administration" && !loading && !error;
  return <section className={styles.page} aria-label="Maker attestation workspace">
    {identity?.canAdminister === true && !loading && !error && <TabList aria-label="App experience"
      selectedValue={workspace} onTabSelect={(_, data) => setWorkspace(String(data.value))}>
      <Tab value="administration">Administration</Tab><Tab value="reviews">My reviews</Tab>
    </TabList>}
    {administration ? <>
      <Text size={200} className={styles.secondary}>Signed in as {identity.displayName}. Administrator access is verified by Dataverse.</Text>
      <AdministrationView initialCampaignId={selector.campaignId} />
    </> : <section className={styles.page} aria-label="Your resource reviews">
    <div className={styles.heading}>
      <div className={styles.intro}>
        <Title1 as="h1">Your resource reviews</Title1>
        <Text className={styles.secondary}>Review the resources assigned to you and record whether to keep them, retire them, or flag an ownership issue.</Text>
        {identity && !loading && !error && <Text size={200} className={styles.secondary}>Signed in as {identity.displayName}. Only your assignments are shown.</Text>}
      </div>
      <Button icon={<ArrowClockwise20Regular />} disabled={loading} onClick={refresh}>Refresh</Button>
    </div>
    {loading ? <LoadingPane /> : error ? <div className={styles.failure}>
      <ErrorPane error={error} /><Button onClick={refresh}>Try again</Button>
    </div> : <>
      <div className={styles.tools}>
        <TabList selectedValue={tab} onTabSelect={(_, data) => setTab(String(data.value))}>
          <Tab value="pending">To review ({pendingCount})</Tab>
          <Tab value="history">History ({historyCount})</Tab>
        </TabList>
        <Input className={styles.search} aria-label="Find a resource" placeholder="Find a resource, environment, or campaign"
          contentBefore={<Search20Regular />} value={search} onChange={(_, data) => setSearch(data.value)} />
      </div>
      <div className={styles.surface}>
        {visible.length ? <Table className={styles.table} aria-label={tab === "pending" ? "Resources to review" : "Resource review history"}>
          <TableHeader><TableRow>
            <TableHeaderCell>Resource</TableHeaderCell><TableHeaderCell>Environment</TableHeaderCell>
            <TableHeaderCell>Response</TableHeaderCell><TableHeaderCell>Review</TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>{visible.map((item) => <TableRow key={item.itemId}>
            <TableCell><div className={styles.resource}>
              <Text weight="semibold">{item.resourceName}</Text>
              <Text size={200} className={styles.secondary}>{resourceLabel(item.resourceType)} &middot; {item.campaignTitle}</Text>
            </div></TableCell>
            <TableCell>{item.environmentName}</TableCell>
            <TableCell><div className={styles.status}>
              <Badge appearance="tint" color={item.choice === "keep" ? "success" : item.choice === "retire" ? "warning" : "informative"}>
                {item.choice ? choiceLabels[item.choice] : pending(item) ? "Awaiting response" :
                  item.campaignPhase === "closed" ? "Campaign closed" : "Not active"}
              </Badge>
              {!item.isCurrent && <Text size={200} className={styles.secondary}>Previous cycle {item.cycle}</Text>}
            </div></TableCell>
            <TableCell><Button appearance={pending(item) ? "primary" : "secondary"}
              aria-label={`${pending(item) ? "Review" : "View"} ${item.resourceName}`}
              onClick={() => setSelectedId(item.itemId)}>{pending(item) ? "Review" : "View response"}</Button></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <div className={styles.empty}>
          <Text weight="semibold">{search ? "No matching resources" :
            items.length === 0 ? "No resource reviews assigned" : tab === "pending" ? "You are up to date" : "No review history yet"}</Text>
          <Text className={styles.secondary}>{search ? "Try another resource name, environment, or campaign." :
            items.length === 0 ? "Only reviews assigned to your signed-in account appear here." :
              tab === "pending" ? "There are no active resources awaiting your response." : "Submitted responses and previous cycles will appear here."}</Text>
        </div>}
      </div>
      <Text size={200} className={styles.secondary}>Open a recorded response to update it while the campaign is open. Choosing Retire does not delete or change a resource.</Text>
    </>}
    {selected && <ResponseDrawer key={selected.itemId} item={selected} onClose={() => setSelectedId(null)}
      onSaved={(saved) => setItems((previous) => previous.map((item) => item.itemId === saved.itemId ? saved : item))} />}
    </section>}
  </section>;
}
