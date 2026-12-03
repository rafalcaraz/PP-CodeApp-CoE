import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Field, Select, Text } from "@fluentui/react-components";
import { ArrowRightRegular, DismissRegular } from "@fluentui/react-icons";
import { consumptionTimeline, creditAmount, reportedWorkloads, type ConsumptionGrain, type ConsumptionMetric, type ConsumptionRow, type ReportedWorkload, type ReconciledCreditReport, type ReportRange } from "../../shared/credit-reports";
import { ConsumptionTrend } from "../../components/credit-reports/ConsumptionCharts";
import { useCostStyles } from "./styles";

function workloadStatus(status: ReportedWorkload["status"]) {
  return {
    notAttempted: "Report only", matched: "Current match", schemaMissing: "Schema unavailable",
    notFound: "No current match", ambiguous: "Needs review", incomplete: "Identity incomplete",
  }[status];
}

export function WorkloadStatus({ workload, showSource = false }: { workload: ReportedWorkload; showSource?: boolean }) {
  const styles = useCostStyles();
  return <><Badge className={styles.matchStatus} appearance="tint" color={workload.status === "matched" ? "success" : workload.status === "ambiguous" || workload.status === "incomplete" ? "warning" : "informative"}>
    {workloadStatus(workload.status)}
  </Badge>{showSource && workload.status !== "notAttempted" && <div className={styles.secondary}>{workload.inventorySource}</div>}</>;
}

export function ConsumptionWorkloads({ rows, metric, inspectedKey, onInspect, onAnalyze, onReport, report, grain, inventoryLoadedAt, appInventoryLoadedAt, active, range }: {
  rows: readonly ConsumptionRow[]; metric: ConsumptionMetric; inspectedKey: string; onInspect: (key: string) => void;
  onAnalyze: (key: string, keys: readonly string[]) => void; report: ReconciledCreditReport; grain: ConsumptionGrain;
  onReport: (key: string) => void;
  inventoryLoadedAt?: string; appInventoryLoadedAt?: string;
  active: boolean; range: ReportRange | null;
}) {
  const styles = useCostStyles();
  const [status, setStatus] = useState("all"), [limit, setLimit] = useState(25);
  const workloads = useMemo(() => reportedWorkloads(rows, metric), [rows, metric]);
  const visible = workloads.filter((row) => status === "all" || row.status === status);
  const inspected = visible.find((row) => row.key === inspectedKey);
  const index = visible.findIndex((row) => row.key === inspectedKey);
  const shown = Math.max(limit, index + 1);
  const detailColumn = inspectedKey ? styles.workloadHidden : styles.workloadDesktop;
  const buttons = useRef(new Map<string, HTMLButtonElement | HTMLAnchorElement>());
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  useEffect(() => { if (active && inspectedKey) title.current?.focus(); }, [inspectedKey, active]);
  useLayoutEffect(() => { if (active && list.current) list.current.scrollTop = scroll.current; }, [active]);
  function closeInspection() {
    onInspect("");
    requestAnimationFrame(() => { if (list.current) list.current.scrollTop = scroll.current; buttons.current.get(inspectedKey)?.focus(); });
  }
  const selectedRows = useMemo(() => rows.filter((row) => row.resourceKey === inspectedKey), [rows, inspectedKey]);
  const buckets = useMemo(() => consumptionTimeline(selectedRows, report.rows, range, grain),
    [selectedRows, report.rows, range, grain]);
  return <section className={styles.list} aria-label="Reported workloads">
    <div className={styles.spread}>
      <div className={styles.list}><Text as="h3" weight="semibold">Reported workloads</Text><Text as="p" className={styles.muted}>
        {workloads.length} reported entries
      </Text></div>
      <Field label="Inventory match"><Select value={status} onChange={(_, data) => { setStatus(data.value); setLimit(25); onInspect(""); }}>
        <option value="all">All reported workloads</option>
        <option value="matched">Current match</option><option value="notAttempted">Report only</option>
        <option value="notFound">No current match</option><option value="schemaMissing">Schema unavailable</option>
        <option value="ambiguous">Needs review</option><option value="incomplete">Identity incomplete</option>
      </Select></Field>
    </div>
    <div className={styles.workloadWorkspace} data-inspecting={!!inspectedKey}>
    <div className={styles.workloadBrowser} data-inspecting={!!inspectedKey}>
    {!visible.length ? <Text role="status">No reported workloads match this inventory filter. Choose All reported workloads to include every entry.</Text> :
      <div ref={list} onScroll={(event) => { if (active && event.currentTarget.scrollHeight > 0) scroll.current = event.currentTarget.scrollTop; }} className={styles.workloadList} role="region" tabIndex={0} aria-label="Reported workload list">
        <table className={styles.table}><caption className={styles.visuallyHidden}>Reported workload credits</caption>
          <thead><tr><th>Reported workload</th><th className={detailColumn}>Environment</th><th className={detailColumn}>Billed credits</th>
            <th className={detailColumn}>Nonbilled credits</th><th>Total credits</th><th className={detailColumn}>Inventory</th></tr></thead>
          <tbody>{visible.slice(0, shown).map((row) => <tr key={row.key} className={inspectedKey === row.key ? styles.selectedWorkload : undefined}>
            <td><Button appearance="subtle" className={styles.workloadLink} icon={<ArrowRightRegular />} iconPosition="after"
              ref={(element) => { if (element) buttons.current.set(row.key, element); else buttons.current.delete(row.key); }}
              aria-pressed={inspectedKey === row.key} onClick={() => onInspect(row.key)}>{row.name}</Button>
              {row.currentNames.length > 0 && !row.currentNames.includes(row.name) &&
                <div className={styles.secondary}>Current name: {row.currentNames.join(", ")}</div>}
              <div className={inspectedKey ? styles.workloadIdentity : styles.workloadMobile}><span className={styles.secondary}>{row.environmentName}</span><WorkloadStatus workload={row} /></div>
            </td>
            <td className={detailColumn}>{row.environmentName}</td>
            <td className={`${styles.numeric} ${detailColumn}`}>{creditAmount(row.first)}</td><td className={`${styles.numeric} ${detailColumn}`}>{creditAmount(row.second)}</td>
            <td className={styles.numeric}><strong>{creditAmount(row.total)}</strong></td>
            <td className={detailColumn}><WorkloadStatus workload={row} showSource /></td>
          </tr>)}</tbody>
        </table>
      </div>}
    {visible.length > shown && <Button className={styles.resumeButton} onClick={() => setLimit(shown + 25)}>Show more workloads</Button>}
    </div>
    {inspectedKey && <aside className={styles.workloadInspector} aria-label="Workload quick inspection"
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeInspection(); } }}>
      <div className={styles.spread}><Text as="h3" ref={title} tabIndex={-1} weight="semibold">{inspected?.name || "Workload no longer in this list"}</Text>
        <Button appearance="subtle" icon={<DismissRegular />} aria-label="Close workload inspection" onClick={closeInspection} /></div>
      {inspected ? <>
        <div className={styles.row} aria-label="Quick inspection navigation">
          <Button disabled={index <= 0} onClick={() => onInspect(visible[index - 1].key)}>Previous workload</Button>
          <Text>{index + 1} of {visible.length}</Text>
          <Button disabled={index >= visible.length - 1} onClick={() => {
            setLimit(Math.max(limit, index + 2)); onInspect(visible[index + 1].key);
          }}>Next workload</Button>
        </div>
        <Text>{inspected.environmentName} · {inspected.firstDate} – {inspected.lastDate} UTC</Text>
        <WorkloadStatus workload={inspected} />
        <dl className={styles.inspectionTotals}>
          <dt>Total credits</dt><dd>{creditAmount(inspected.total)}</dd>
          <dt>Billed credits</dt><dd>{creditAmount(inspected.first)}</dd>
          <dt>Nonbilled credits</dt><dd>{creditAmount(inspected.second)}</dd>
        </dl>
        <ConsumptionTrend compact buckets={buckets} metric={metric} funding={false} />
        <Text>Reported name: {inspected.reportedNames.join(", ") || "Not reported"}</Text>
        <Text>{inspected.inventorySource} name: {inspected.currentNames.join(", ") || "Not resolved"}</Text>
        {(inspected.inventorySource === "Agent inventory" ? inventoryLoadedAt : appInventoryLoadedAt) &&
          <div className={styles.secondary}>Inventory read: {inspected.inventorySource === "Agent inventory" ? inventoryLoadedAt : appInventoryLoadedAt}</div>}
        {(inspected.status === "notFound" || inspected.status === "incomplete" || inspected.status === "ambiguous") &&
          <Text>No verified current identity. Reported usage is retained; this does not establish deletion.</Text>}
        <Button appearance="primary" icon={<ArrowRightRegular />} iconPosition="after" onClick={() => onAnalyze(inspected.key, visible.map((row) => row.key))}>Open workload analysis</Button>
        <Button onClick={() => onReport(inspected.key)}>Create maker report</Button>
      </> : <Text role="status">The reports or filters changed. Close inspection to choose another workload.</Text>}
    </aside>}
    </div>
  </section>;
}
