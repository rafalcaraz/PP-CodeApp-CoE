import { Disclosure } from "../../shared/ui/Disclosure";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Checkbox, Field, Input, Select, Tab, TabList, Text } from "@fluentui/react-components";
import {
  creditReportScopes, reconcileCreditReports, useCreditReportCaptures,
  type ReconciledCreditReport,
} from "../../shared/credit-reports";
import { ErrorPane, LoadingPane } from "../../components/Status";
import { formatApiError } from "../../shared/api-explorer/schema";
import {
  concentration, consumptionRange, consumptionTimeline, creditAmount, creditLabels, filterConsumptionRows, groupConsumption,
  latestFundingSnapshots, MANAGED_APP_SCENARIO, prepareConsumptionRows, rankedChartGroups, reportedWorkloads, resolveConsumptionGrain, totalConsumption,
  type ConsumptionDimension, type ConsumptionFilter, type ConsumptionGrainMode, type ConsumptionInventory,
  type ConsumptionMetric, type ConsumptionTotal, type ManagedAppConsumptionInventory,
} from "../../shared/credit-reports";
import { loadConsumptionInventory, loadManagedAppConsumptionInventory } from "../../data/dashboardCreditInventory";
import { ConsumptionRanking, ConsumptionTrend } from "../../components/credit-reports/ConsumptionCharts";
import { ConsumptionFamily } from "../../components/credit-reports/ConsumptionFamily";
import { CreditReportAreas } from "../../components/credit-reports/CreditReportAreas";
import { CreditChartView } from "../../components/credit-reports/CreditChartView";
import { CreditReportRows } from "../../components/credit-reports/CreditReportRows";
import { ConsumptionWorkloads, WorkloadStatus } from "./ConsumptionWorkloads";
import { AgentReportDialog } from "./agent-report/AgentReportDialog";
import { useCostStyles } from "./styles";

type View = "overview" | "explorer" | "families" | "funding";
const PAGE_SIZE = 25;
const filterLabels: Record<string, string> = {
  startDate: "from date", endDate: "through date", environmentId: "environment", resourceKey: "workload",
  family: "deployment schema", group: "current group", product: "product", feature: "feature", scenarioName: "scenario",
  knowledgeSource: "knowledge source", channel: "channel", model: "model", tool: "tool", search: "search",
};
const dimensions: { value: ConsumptionDimension; label: string }[] = [
  { value: "environment", label: "Environment" }, { value: "resource", label: "Resource" },
  { value: "Product", label: "Product" }, { value: "Feature", label: "Feature" },
  { value: "Channel", label: "Channel" }, { value: "LLMModel", label: "Model" }, { value: "ToolUsed", label: "Tool" },
  { value: "ScenarioName", label: "Scenario" }, { value: "KnowledgeSources", label: "Knowledge source" },
  { value: "group", label: "Current environment group" }, { value: "family", label: "Schema family candidates" },
];

export function ConsumptionDashboard({ onAcquire, onCustomize, loading = false, active = true }: { onAcquire: () => void; onCustomize?: () => void; loading?: boolean; active?: boolean }) {
  const styles = useCostStyles(), captures = useCreditReportCaptures();
  const [view, setView] = useState<View>("overview");
  const [consumptionView, setConsumptionView] = useState<View>("overview");
  const [workloadView, setWorkloadView] = useState<View>("explorer");
  const [consumptionScope, setConsumptionScope] = useState(""), [fundingScope, setFundingScope] = useState("");
  const funding = view === "funding";
  const name = funding ? "BillingDetailsPerEnvironment" : "FeatureDetailsPerResource";
  const scopes = useMemo(() => creditReportScopes(captures, name), [captures, name]);
  const key = funding ? fundingScope : consumptionScope;
  const scope = scopes.find((scope) => scope.key === key) ?? scopes[0];
  const report = useMemo(() => scope ? reconcileCreditReports(captures, name, scope.key) : undefined, [captures, name, scope]);
  return <section className={`${styles.root} ${styles.experience}`} aria-label="Consumption and value dashboard">
    <div className={styles.header}>
      <div className={styles.spread}><Text as="h2" size={600} weight="semibold">Credit usage</Text>
        <div className={styles.row}>{onCustomize && <Button appearance="subtle" onClick={onCustomize}>Customize dashboard</Button>}
          <Button onClick={onAcquire}>Manage data</Button></div></div>
      <Text className={styles.coverage}>See what is driving usage. Follow the credits to a workload.</Text>
    </div>
    <TabList aria-label="Consumption views" selectedValue={view === "families" ? "explorer" : view} className={styles.tabs}
      onTabSelect={(_, data) => {
        if (data.value === "funding") setView("funding");
        else if (data.value === "overview") { setView("overview"); setConsumptionView("overview"); }
        else if (data.value === "explorer") { setView(workloadView); setConsumptionView(workloadView); }
      }}>
      <Tab value="overview">Overview</Tab><Tab value="explorer">Workloads</Tab><Tab value="funding">Funding</Tab>
    </TabList>
    <div className={styles.sourceBar}><Badge appearance="tint">{funding ? "Environment funding report" : "Resource consumption report"}</Badge>
      <span>{report?.observedRange ? `${report.observedRange.startDate} – ${report.observedRange.endDate} UTC` : "Daily CSV source"} · Credits, not currency</span></div>
    {scope && scopes.length > 1 && <Field label={funding ? "Funding data scope" : "Consumption data scope"} className={styles.reportPicker}>
      <Select value={scope.key} onChange={(_, data) => funding ? setFundingScope(data.value) : setConsumptionScope(data.value)}>
        {scopes.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
      </Select>
    </Field>}
    {scope?.key.startsWith("capture:") && <Text size={200} className={styles.warning}>
      Tenant not verified. This file stays separate; assign its tenant in Manage data to combine history.
    </Text>}
    {(["FeatureDetailsPerResource", "BillingDetailsPerEnvironment"] as const).map((reportName) => {
      const reportScopes = creditReportScopes(captures, reportName);
      const selectedKey = reportName === "BillingDetailsPerEnvironment" ? fundingScope : consumptionScope;
      const selectedScope = reportScopes.find((entry) => entry.key === selectedKey) ?? reportScopes[0];
      const selectedReport = selectedScope ? reconcileCreditReports(captures, reportName, selectedScope.key) : undefined;
      return selectedReport && <div key={`${reportName}:${selectedScope?.key}`} role="region" aria-label={`${reportName === "BillingDetailsPerEnvironment" ? "Funding" : "Resource"} reporting workspace`} hidden={name !== reportName}>
        <ConsumptionWorkspace active={active && name === reportName} report={selectedReport} view={reportName === "BillingDetailsPerEnvironment" ? "funding" : consumptionView}
          onView={(next) => { setView(next); if (next !== "funding") setConsumptionView(next); if (next === "families" || next === "explorer") setWorkloadView(next); }} />
      </div>;
    })}
    {!report && (
      loading ? <LoadingPane label="Checking saved reports..." /> : <div className={styles.emptyReport}><Text as="h3" size={400} weight="semibold">{funding ? "Load an environment billing report" : "Load a resources & features report"}</Text>
        <Text>Request or upload its Daily CSV in Manage data. Missing data is not zero usage.</Text>
        <Button className={styles.resumeButton} onClick={onAcquire}>Request or upload reports</Button>
      </div>)}
  </section>;
}

function ConsumptionWorkspace({ report, view, onView, active }: {
  report: ReconciledCreditReport; view: View; onView: (view: View) => void; active: boolean;
}) {
  const styles = useCostStyles(), funding = report.name === "BillingDetailsPerEnvironment", labels = creditLabels(funding);
  const [filter, setFilter] = useState<ConsumptionFilter>({});
  const [metric, setMetric] = useState<ConsumptionMetric>("total");
  const [grainMode, setGrainMode] = useState<ConsumptionGrainMode>("auto");
  const [reportDetails, setReportDetails] = useState(false), [filtersOpen, setFiltersOpen] = useState(false), [matchOpen, setMatchOpen] = useState(false);
  const [stageLabels, setStageLabels] = useState<Record<string, string>>({});
  const [comparisonReturn, setComparisonReturn] = useState<ConsumptionFilter>();
  const [listReturn, setListReturn] = useState<{ filter: ConsumptionFilter; view: View; dimension: ConsumptionDimension; page: number; scrollY: number }>();
  const [workloadReturn, setWorkloadReturn] = useState<ConsumptionFilter>();
  const [navigationKeys, setNavigationKeys] = useState<readonly string[]>([]);
  const [inspectedKey, setInspectedKey] = useState("");
  const [periodOpen, setPeriodOpen] = useState(false);
  const [makerReport, setMakerReport] = useState<{ key: string; schema: string }>();
  const [dimension, setDimension] = useState<ConsumptionDimension>("environment");
  const [share, setShare] = useState(false), [page, setPage] = useState(0);
  const [inventory, setInventory] = useState<ConsumptionInventory>();
  const [appInventory, setAppInventory] = useState<ManagedAppConsumptionInventory>();
  const [confirmed, setConfirmed] = useState(false), [matching, setMatching] = useState(false), [inventoryError, setInventoryError] = useState("");
  const matchingController = useRef<AbortController | null>(null);
  const returnScroll = useRef<number | undefined>(undefined);
  const reportOpener = useRef<HTMLElement | null>(null);
  const reportFocusReturn = useRef<number | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const activeFilter = useMemo(() => view === "overview"
    ? { ...(listReturn?.filter ?? filter), resourceKey: undefined, family: undefined, environmentIds: undefined } : filter, [view, listReturn, filter]);
  const search = useDeferredValue(activeFilter.search);
  const rows = useMemo(() => prepareConsumptionRows(report.rows, inventory, appInventory), [report.rows, inventory, appInventory]);
  const options = useMemo(() => {
    const values = (column: string) => [...new Set(report.rows.map((row) => row.cells[column]).filter(Boolean))].sort();
    return {
      environments: [...new Map(rows.map((row) => [row.source.environmentId || "", row.environmentName])).entries()].filter(([id]) => id).sort((a, b) => a[1].localeCompare(b[1])),
      groups: [...new Map(rows.map((row) => [row.groupKey, row.groupName])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
      families: [...new Set(rows.map((row) => row.schemaName).filter(Boolean))].sort(),
      Product: values("Product"), Feature: values("Feature"), ScenarioName: values("ScenarioName"), KnowledgeSources: values("KnowledgeSources"),
      Channel: values("Channel"), LLMModel: values("LLMModel"), ToolUsed: values("ToolUsed"),
    };
  }, [report.rows, rows]);
  const analysis = useMemo(() => {
    try {
      const range = consumptionRange(report.rows, activeFilter);
      const grain = resolveConsumptionGrain(grainMode, range);
      const selected = filterConsumptionRows(rows, { ...activeFilter, search });
      const totals = totalConsumption(selected);
      const groups = groupConsumption(selected, view === "overview" ? "environment" : dimension, metric);
      const resources = groupConsumption(selected, "resource", metric);
      return { data: {
        selected, totals, groups, resources, range, grain,
        workload: view === "explorer" && filter.resourceKey ? reportedWorkloads(rows.filter((row) => row.resourceKey === filter.resourceKey), metric)[0] : undefined,
        buckets: consumptionTimeline(selected, report.rows, range, grain),
        concentration: selected.some((row) => row.source.first < 0 || row.source.second < 0) ? null : concentration(resources, metric, 1),
        ranked: rankedChartGroups(groups),
        matched: totalConsumption(selected.filter((row) => !!row.schemaName)),
        negative: selected.some((row) => row.source.first < 0 || row.source.second < 0),
      } };
    } catch (reason) { return { error: formatApiError(reason) }; }
  }, [report.rows, rows, filter.resourceKey, activeFilter, search, grainMode, dimension, metric, view]);
  const data = analysis.data;
  const listRows = useMemo(() => filterConsumptionRows(rows, listReturn?.filter ?? { ...filter, resourceKey: undefined }),
    [rows, filter, listReturn]);
  const navigation = useMemo(() => {
    const available = new Set(rows.map((row) => row.resourceKey));
    return navigationKeys.filter((key) => available.has(key));
  }, [rows, navigationKeys]);
  useEffect(() => () => {
    matchingController.current?.abort();
    if (returnScroll.current !== undefined) cancelAnimationFrame(returnScroll.current);
    if (reportFocusReturn.current !== undefined) cancelAnimationFrame(reportFocusReturn.current);
  }, []);
  useEffect(() => { if (active && view === "explorer" && filter.resourceKey) heading.current?.focus(); }, [active, view, filter.resourceKey]);

  function change(patch: Partial<ConsumptionFilter>) {
    if (view === "overview" && listReturn) {
      setListReturn({ ...listReturn, filter: { ...listReturn.filter, ...patch } });
    }
    setFilter((previous) => ({ ...previous,
      ...(Object.hasOwn(patch, "family") && patch.family !== previous.family ? { environmentIds: undefined, environmentId: undefined, resourceKey: undefined } : {}),
      ...patch,
    }));
    setPage(0);
  }
  function openAnalysis(key: string, keys: readonly string[]) {
    setListReturn({ filter: activeFilter, view, dimension, page, scrollY: window.scrollY }); setNavigationKeys(keys); setInspectedKey(key);
    setFilter({ ...activeFilter, resourceKey: key }); setDimension("Feature"); onView("explorer"); setPage(0);
  }
  function openMakerReport(key = filter.resourceKey || inspectedKey) {
    reportOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const schema = filter.family || (key ? reportedWorkloads(rows.filter((row) => row.resourceKey === key), "total")[0]?.schemaName : "") || "";
    setMakerReport({ key, schema });
  }
  function closeMakerReport() {
    const opener = reportOpener.current;
    setMakerReport(undefined);
    reportFocusReturn.current = requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
  }
  function backToList() {
    setFilter(listReturn?.filter ?? {}); setDimension(listReturn?.dimension ?? "environment");
    setPage(listReturn?.page ?? 0);
    const scrollY = listReturn?.scrollY ?? 0;
    returnScroll.current = requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: "instant" }));
    onView(listReturn?.view ?? "explorer"); setListReturn(undefined); setComparisonReturn(undefined); setWorkloadReturn(undefined);
  }
  function compareDeployments() {
    if (!data?.workload?.schemaName) return;
    setWorkloadReturn(filter);
    setFilter({ ...filter, family: data.workload.schemaName, resourceKey: undefined, environmentId: undefined, environmentIds: undefined, search: undefined });
    onView("families");
  }
  function drill(group: ConsumptionTotal, selectedDimension: ConsumptionDimension) {
    if (group.key === "__other__") { setPage(0); if (!funding) onView("explorer"); return; }
    if (selectedDimension === "environment" && group.key) change({ environmentId: group.key });
    else if (selectedDimension === "resource") { openAnalysis(group.key, data?.resources.map((row) => row.key) ?? []); return; }
    else if (selectedDimension === "family" && group.key) { change({ family: group.key, environmentId: undefined, environmentIds: undefined, resourceKey: undefined }); onView("families"); return; }
    else if (selectedDimension === "group") change({ group: group.key });
    else if (selectedDimension !== "family" && selectedDimension !== "environment" && group.key) {
      const key = { Product: "product", Feature: "feature", ScenarioName: "scenarioName", Channel: "channel", LLMModel: "model", ToolUsed: "tool", KnowledgeSources: "knowledgeSource" }[selectedDimension];
      change({ [key]: group.key });
    } else return;
    if (!funding) onView("explorer");
  }
  async function matchInventory(apps = false) {
    const controller = new AbortController();
    matchingController.current = controller; setMatching(true); setInventoryError("");
    try {
      if (apps) {
        const result = await loadManagedAppConsumptionInventory(controller.signal);
        if (!controller.signal.aborted) setAppInventory(result);
      } else {
        const result = await loadConsumptionInventory(controller.signal);
        if (!controller.signal.aborted) setInventory(result);
      }
    } catch (reason) { if (!controller.signal.aborted) setInventoryError(formatApiError(reason)); }
    finally { if (!controller.signal.aborted) setMatching(false); }
  }
  const activeFilters = Object.entries(activeFilter).filter(([, value]) => typeof value === "string" && value !== "");
  const selectedResource = filter.resourceKey ? rows.find((row) => row.resourceKey === filter.resourceKey) : undefined;
  const selectedWorkload = data?.workload;
  const selectedInventory = selectedWorkload?.inventorySource === "Agent inventory" ? inventory
    : selectedWorkload?.inventorySource === "Managed-app inventory" ? appInventory : undefined;
  const effectiveDimension = view === "overview" ? "environment" : dimension;
  const currentPage = Math.min(page, Math.max(0, Math.ceil((data?.groups.length ?? 0) / PAGE_SIZE) - 1));
  return <div className={styles.root}>
    <div className={styles.spread}>
      <Text>{data?.range ? `${data.range.startDate} – ${data.range.endDate} UTC` : "Loaded reporting period"} · {metric === "total" ? "All credits" : metric === "billed" ? labels.first : labels.second}</Text>
      <Button aria-expanded={periodOpen} onClick={() => setPeriodOpen(!periodOpen)}>Period and view options</Button>
    </div>
    <div hidden={!periodOpen}><div className={styles.toolbar}>
      <Field label="Analysis from UTC"><Input type="date" value={activeFilter.startDate || ""} onChange={(_, data) => change({ startDate: data.value })} /></Field>
      <Field label="Analysis through UTC"><Input type="date" value={activeFilter.endDate || ""} onChange={(_, data) => change({ endDate: data.value })} /></Field>
      <Field label="Consumption metric"><Select value={metric} onChange={(_, data) => {
        if (["total", "billed", "nonbilled"].includes(data.value)) { setMetric(data.value as ConsumptionMetric); setPage(0); }
      }}>
        <option value="total">All reported consumption</option><option value="billed">{labels.first}</option><option value="nonbilled">{labels.second}</option>
      </Select></Field>
      <Field label="Trend granularity"><Select value={grainMode} onChange={(_, data) => {
        if (["auto", "day", "week", "month"].includes(data.value)) setGrainMode(data.value as ConsumptionGrainMode);
      }}><option value="auto">Auto{data ? ` · ${data.grain === "day" ? "Daily" : data.grain === "week" ? "Weekly" : "Monthly"}` : ""}</option>
        <option value="day">Daily</option><option value="week">Weekly (Monday UTC)</option><option value="month">Monthly</option></Select></Field>
    </div></div>
    <div className={styles.toolbar}>
      <Field label="Consumption environment"><Select value={activeFilter.environmentId || ""} onChange={(_, data) => change({ environmentId: data.value })}>
        <option value="">All reported environments</option>{options.environments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </Select></Field>
      {!funding && <Field label="Search consumption"><Input type="search" value={activeFilter.search || ""} onChange={(_, data) => change({ search: data.value })} /></Field>}
    </div>
    <div className={styles.row}>
      {!funding && <><Button aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>More filters</Button>
        <Button aria-expanded={matchOpen} onClick={() => setMatchOpen(!matchOpen)}>{inventory || appInventory ? "Inventory match" : "Enrich with inventory"}</Button>
        {!selectedWorkload && view !== "families" && !(view === "explorer" && inspectedKey) &&
          <Button onClick={() => openMakerReport()}>Create maker report</Button>}</>}
      <Button aria-expanded={reportDetails} onClick={() => setReportDetails(!reportDetails)}>Report details</Button>
    </div>
    {reportDetails && <section className={styles.investigation} aria-label="Report details">
      <Text as="h3" weight="semibold">Where these numbers come from</Text>
      <Text>{report.name} · {funding ? "BilledDate" : "ConsumptionDate"} · Daily source files</Text>
      <Text>{report.captureIds.length} retained captures; {Object.keys(report.daySources).length} reported UTC days. The newest loaded capture wins each reported day.</Text>
      <Text>Loaded {report.loadedAt}. Retrieval time is not service generation time; report rows do not establish complete resource coverage.</Text>
      <Text>Inventory is current context, not historical proof. No current match does not mean deleted: visibility, timing, filtering and unsupported resource types can also prevent a match.</Text>
      <Text>Weekly periods start Monday UTC. Auto uses Daily up to 14 days, Weekly up to 90 days, then Monthly. * marks partial report-day coverage; missing activity stays unknown.</Text>
      <Text>Tenant scope is a file claim or explicit operator assignment, not identity verification. Temporary comparison labels do not establish lifecycle stages or ALM lineage.</Text>
      <CreditReportAreas report={report} inline />
    </section>}
    {!funding && filtersOpen && <section className={styles.investigation} aria-label="Additional consumption filters"><div className={styles.toolbar}>
      {([
        ["product", "Product", "Product"], ["feature", "Feature", "Feature"], ["channel", "Channel", "Channel"],
        ["model", "LLMModel", "Model"], ["tool", "ToolUsed", "Tool"], ["scenarioName", "ScenarioName", "Scenario"],
        ["knowledgeSource", "KnowledgeSources", "Knowledge source"],
      ] as const).map(([key, column, label]) => <Field key={key} label={`Consumption ${label.toLowerCase()}`}>
        <Select value={activeFilter[key] || ""} onChange={(_, data) => change({ [key]: data.value })}>
          <option value="">All reported values</option>{options[column].map((value) => <option key={value} value={value}>{value}</option>)}
        </Select></Field>)}
      {(inventory || appInventory) && <Field label="Current environment group"><Select value={activeFilter.group ?? "*"} onChange={(_, data) => change({ group: data.value === "*" ? undefined : data.value })}>
        <option value="*">All current groups</option>{options.groups.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </Select></Field>}
    </div></section>}
    <div className={styles.row} aria-label="Active consumption filters">
      {activeFilters.map(([key, value]) => <Button key={key} size="small" appearance="subtle" onClick={() => change({ [key]: undefined })}>
        Clear {filterLabels[key] || key}: {key === "resourceKey" ? selectedResource?.resourceName || value : value}
      </Button>)}
      {activeFilter.environmentIds && <Button size="small" appearance="subtle" onClick={() => change({ environmentIds: undefined, environmentId: undefined })}>
        Comparison environments: {activeFilter.environmentIds.length} selected · Clear
      </Button>}
      {(activeFilters.length > 0 || activeFilter.environmentIds) && <Button onClick={() => { setFilter({}); setStageLabels({}); setComparisonReturn(undefined); setListReturn(undefined); setWorkloadReturn(undefined); setInspectedKey(""); setPage(0); }}>Reset consumption filters</Button>}
    </div>
    {comparisonReturn && view !== "overview" && <Button className={styles.resumeButton} onClick={() => { setFilter(comparisonReturn); setComparisonReturn(undefined); onView("families"); }}>Back to environment comparison</Button>}
    {analysis.error && <ErrorPane title="Consumption analysis unavailable" message={analysis.error} />}
    {inventoryError && !matchOpen && <ErrorPane title="Inventory matching failed" message={inventoryError} />}
    {((view === "explorer" && filter.resourceKey) || view === "families") && <nav className={styles.row} aria-label="Investigation path">
      <Button appearance="subtle" onClick={backToList}>{listReturn?.view === "overview" ? "Back to overview" : "Back to workloads"}</Button>
      <Text aria-hidden>/</Text>
      {view === "families" && workloadReturn ? <Button appearance="subtle" onClick={() => {
        setFilter(workloadReturn); setWorkloadReturn(undefined); setComparisonReturn(undefined); onView("explorer");
      }}>Back to workload analysis</Button> : <Text>Workload analysis</Text>}
      {view === "families" && <><Text aria-hidden>/</Text><Text>Deployment comparison</Text></>}
    </nav>}
    {selectedWorkload && navigation.length > 0 && !comparisonReturn && <div className={styles.row} aria-label="Workload navigation">
      <Button disabled={navigation.indexOf(selectedWorkload.key) <= 0} onClick={() => {
        const key = navigation[navigation.indexOf(selectedWorkload.key) - 1]; setFilter({ ...(listReturn?.filter ?? filter), resourceKey: key }); setInspectedKey(key);
      }}>Previous workload</Button>
      <Text>{navigation.indexOf(selectedWorkload.key) + 1} of {navigation.length}</Text>
      <Button disabled={navigation.indexOf(selectedWorkload.key) < 0 || navigation.indexOf(selectedWorkload.key) >= navigation.length - 1} onClick={() => {
        const key = navigation[navigation.indexOf(selectedWorkload.key) + 1]; setFilter({ ...(listReturn?.filter ?? filter), resourceKey: key }); setInspectedKey(key);
      }}>Next workload</Button>
    </div>}
    {selectedWorkload && <section className={styles.investigation} aria-label="Workload identity">
      <div className={styles.spread}><Text as="h3" ref={heading} tabIndex={-1} weight="semibold">{selectedWorkload.name}</Text>
        <WorkloadStatus workload={selectedWorkload} /></div>
      {(selectedWorkload.reportedNames.length !== 1 || selectedWorkload.reportedNames[0] !== selectedWorkload.name) &&
        <Text>Reported name: {selectedWorkload.reportedNames.join(", ") || "Not reported"}</Text>}
      <Text>Environment: {selectedWorkload.environmentName} · Activity: {selectedWorkload.firstDate} – {selectedWorkload.lastDate} UTC</Text>
      <Text>{selectedWorkload.inventorySource} name: {selectedWorkload.currentNames.join(", ") || "Not resolved"}</Text>
      {selectedInventory && <div className={styles.secondary}>Current inventory read: {selectedInventory.loadedAt}</div>}
      {(selectedWorkload.status === "notFound" || selectedWorkload.status === "incomplete" || selectedWorkload.status === "ambiguous") &&
        <Text>No verified current identity for this entry. Its reported usage is retained; this does not establish deletion.</Text>}
      <div className={styles.secondary}>Resource ID: {selectedWorkload.resourceId || "Not reported"}{selectedWorkload.schemaName ? ` · Current schema: ${selectedWorkload.schemaName}` : ""}</div>
      {selectedWorkload.schemaName && <Button appearance="primary" className={styles.resumeButton} onClick={compareDeployments}>Compare deployments</Button>}
      <Button className={styles.resumeButton} onClick={() => openMakerReport()}>Create maker report</Button>
    </section>}
    {!funding && matchOpen && <section className={styles.investigation} aria-label="Current inventory matching">
      <div className={styles.form}>
        <Text>Match exact environment + resource IDs to current agent inventory. Reported names and unmatched entries remain available.</Text>
        <Checkbox label="I confirm this report scope belongs to the connected inventory tenant" checked={confirmed} onChange={(_, data) => setConfirmed(data.checked === true)} />
        <Button className={styles.resumeButton} disabled={!confirmed || matching} onClick={() => void matchInventory()}>{inventory ? "Refresh current inventory match" : "Match current inventory"}</Button>
        {rows.some((row) => row.source.cells.ScenarioName?.trim() === MANAGED_APP_SCENARIO) &&
          <Button className={styles.resumeButton} disabled={!confirmed || matching} onClick={() => void matchInventory(true)}>{appInventory ? "Refresh AppStudio app match" : "Match AppStudio apps"}</Button>}
        {matching && <LoadingPane label="Reading current inventory. No partial matches will be applied." />}
        {inventoryError && <ErrorPane title="Inventory matching failed" message={inventoryError} />}
        {inventory && <Text size={200}>Matched using inventory loaded {inventory.loadedAt}. {inventory.agents.length} agent records read. Unresolved resources remain in all consumption totals.</Text>}
        {appInventory && <Text>Managed-app inventory loaded {appInventory.loadedAt}. {appInventory.apps.length} app records read. Only exact AppStudio IDs are matched.</Text>}
      </div>
    </section>}
    {data && <>
      {data.selected.length > 0 && view !== "families" && <div className={styles.metrics} aria-label="Consumption summary">
        <div className={styles.metric}><span>Total reported credits</span><strong className={styles.metricValue}>{creditAmount(data.totals.total)}</strong></div>
        <div className={styles.metric}><span>{labels.first}</span><strong className={styles.metricValue}>{creditAmount(data.totals.first)}</strong></div>
        <div className={styles.metric}><span>{labels.second}</span><strong className={styles.metricValue}>{creditAmount(data.totals.second)}</strong></div>
      </div>}
      {!funding && <div hidden={view !== "explorer" || !!filter.resourceKey || !!filter.family}>
        <ConsumptionWorkloads rows={listRows} metric={metric} inspectedKey={inspectedKey} onInspect={setInspectedKey} onAnalyze={openAnalysis}
          onReport={openMakerReport}
          active={active && view === "explorer" && !filter.resourceKey && !filter.family} range={data.range}
          report={report} grain={data.grain} inventoryLoadedAt={inventory?.loadedAt} appInventoryLoadedAt={appInventory?.loadedAt} />
      </div>}
      {!data.selected.length && view !== "families" ? <Text role="status">No reported activity matches this scope and these filters. Missing activity is not inferred as zero. Adjust or reset the filters.</Text> : <>
        {!funding && view === "overview" && <div className={styles.insights} aria-label="Consumption observations">
          <Text>{!data.negative && data.totals.total > 0
            ? `${(data.totals.second / data.totals.total * 100).toFixed(1)}% of reported credits are nonbilled.`
            : "Signed adjustments or zero consumption prevent a meaningful percentage mix."}</Text>
          {data.concentration !== null && <Button appearance="subtle" className={styles.insightButton} onClick={() => drill(data.resources[0], "resource")}>
            Largest resource: {data.resources[0].label} / {(data.concentration * 100).toFixed(1)}% of the selected metric. Inspect resource
          </Button>}
        </div>}
        {view !== "families" && (view !== "explorer" || selectedResource || filter.family) && <><Checkbox label="Show percentage mix" checked={share && metric === "total" && !data.negative} disabled={metric !== "total" || data.negative}
          onChange={(_, value) => setShare(value.checked === true)} />
        <ConsumptionTrend buckets={data.buckets} metric={metric} funding={funding} share={share && metric === "total" && !data.negative} /></>}
        {view === "families" ? <>
          {filter.family ? <ConsumptionFamily key={filter.family} rows={rows} inventory={inventory} family={filter.family} metric={metric}
            onReport={() => openMakerReport()}
            report={report} filter={filter} onChange={change} stageLabels={stageLabels} onStageLabels={setStageLabels} grain={data.grain} showDetails={false}
            onDrill={(patch) => {
              const startDate = data.range && patch.startDate && patch.startDate < data.range.startDate ? data.range.startDate : patch.startDate;
              const endDate = data.range && patch.endDate && patch.endDate > data.range.endDate ? data.range.endDate : patch.endDate;
              setComparisonReturn(filter); change({ ...patch, startDate, endDate }); setDimension("Feature"); onView("explorer");
            }} /> : <Text>Choose a workload with a current schema match to compare deployments.</Text>}
        </> : view === "explorer" && !selectedResource && !filter.family ? null : <>
          <div className={styles.spread}><Text as="h3" size={400} weight="semibold">{view === "overview" ? "Where consumption is concentrated" : "Consumption breakdown"}</Text>
            {view !== "overview" && <Field label="Explore consumption by"><Select value={dimension} onChange={(_, next) => {
              if (dimensions.some((entry) => entry.value === next.value)) { setDimension(next.value as ConsumptionDimension); setPage(0); }
            }}>
              {dimensions.filter((entry) => funding ? entry.value === "environment" : true).map((entry) =>
                <option key={entry.value} value={entry.value} disabled={entry.value === "family" ? !inventory : entry.value === "group" ? !inventory && !appInventory : false}>{entry.label}</option>)}
            </Select></Field>}
          </div>
          <CreditChartView label="Consumption breakdown" chart={<ConsumptionRanking groups={data.ranked} metric={metric} funding={funding} onSelect={(group) => drill(group, effectiveDimension)} />}
            table={<>
          <div className={styles.tableWrap} role="region" aria-label="Consumption breakdown scroll area" tabIndex={0}>
            <table className={styles.table}><caption>Consumption explorer breakdown</caption>
              <thead><tr><th>Group</th><th>{labels.first}</th><th>{labels.second}</th><th>Total credits</th><th>Selected metric share</th></tr></thead>
              <tbody>{data.groups.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((group) => {
                const share = data.negative ? null : concentration([group, ...data.groups.filter((entry) => entry !== group)], metric, 1);
                return <tr key={group.key}><td>
                  <Button appearance="subtle" className={styles.insightButton} onClick={() => drill(group, effectiveDimension)}
                    disabled={!group.key && effectiveDimension !== "group"}>{group.label}</Button>
                  {group.detail && <div className={styles.muted}>{group.detail}</div>}
                </td><td>{creditAmount(group.first)}</td><td>{creditAmount(group.second)}</td><td>{creditAmount(group.total)}</td><td>{share === null ? "Not applicable" : `${(share * 100).toFixed(1)}%`}</td></tr>;
              })}</tbody>
            </table>
          </div>
          <div className={styles.row}><Button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous consumption groups</Button>
            <Text>Page {currentPage + 1} of {Math.max(1, Math.ceil(data.groups.length / PAGE_SIZE))}</Text>
            <Button disabled={(currentPage + 1) * PAGE_SIZE >= data.groups.length} onClick={() => setPage(currentPage + 1)}>Next consumption groups</Button></div>
          </>} />
          {!funding && view === "overview" && <Button appearance="primary" className={styles.resumeButton} onClick={() => { setDimension("resource"); onView("explorer"); }}>Explore workloads</Button>}
        </>}
        {funding && <FundingSnapshots report={report} filter={filter} />}
        {view !== "families" && <CreditReportRows rows={data.selected} report={report} />}
      </>}
    </>}
    {makerReport && !funding && <AgentReportDialog report={report} inventory={inventory} initialKey={makerReport.key} initialSchema={makerReport.schema}
      environmentIds={activeFilter.environmentId ? [activeFilter.environmentId] : activeFilter.environmentIds}
      range={data?.range ?? null} grain={data?.grain ?? "day"} onClose={closeMakerReport} />}
  </div>;
}

function FundingSnapshots({ report, filter }: { report: ReconciledCreditReport; filter: ConsumptionFilter }) {
  const styles = useCostStyles(), [page, setPage] = useState(0);
  const rows = useMemo(() => latestFundingSnapshots(report.rows, filter), [report.rows, filter]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1));
  return <Disclosure summary={<>Latest reported allocation snapshots ({rows.length})</>}>
    <Text className={styles.coverage}>Latest reported snapshot day per environment, entitlement and billing policy inside the selected dates. Multiple rows on that day are preserved, not silently deduplicated. Values may be older than the period end. Not summed across dates, not remaining balance, and not a capacity-utilization percentage.</Text>
    <div className={styles.tableWrap} role="region" aria-label="Funding allocation snapshots scroll area" tabIndex={0}>
      <table className={styles.table}><caption>Latest reported allocation by billing scope</caption>
        <thead><tr><th>Environment</th><th>Snapshot date</th><th>Entitlement</th><th>Billing policy</th><th>Allocated capacity credits</th></tr></thead>
        <tbody>{rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((row, i) => <tr key={i}>
          <td>{row.environmentName || row.environmentId || "Not reported"}</td><td>{row.date}</td>
          <td>{row.cells.EntitlementID || "Not reported"}</td><td>{row.cells.BillingPolicyId || "Not reported"}</td><td>{row.cells.AllocatedCapacityPackCredits || "Not reported"}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className={styles.row}><Button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous snapshots</Button>
      <Text>Page {currentPage + 1} of {Math.max(1, Math.ceil(rows.length / PAGE_SIZE))}</Text>
      <Button disabled={(currentPage + 1) * PAGE_SIZE >= rows.length} onClick={() => setPage(currentPage + 1)}>Next snapshots</Button></div>
  </Disclosure>;
}
