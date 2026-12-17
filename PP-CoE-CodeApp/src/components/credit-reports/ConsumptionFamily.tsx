import { Disclosure } from "../../shared/ui/Disclosure";
import { useId, useMemo, useState } from "react";
import { Button, Checkbox, Field, Input, Select, Text } from "@fluentui/react-components";
import {
  consumptionFamilyEnvironments, consumptionRange, consumptionTimeline, creditAmount, filterConsumptionRows,
  groupConsumption, metricValue, rankedChartGroups, totalConsumption,
  type ConsumptionDimension, type ConsumptionFilter, type ConsumptionInventory, type ConsumptionMetric,
  type ConsumptionRow, type ReconciledCreditReport, type ConsumptionGrain,
} from "../../shared/credit-reports";
import { ConsumptionLine, ConsumptionRanking } from "./ConsumptionCharts";
import { CreditChartView } from "./CreditChartView";
import { CreditReportRows } from "./CreditReportRows";
import { useCreditStyles } from "./styles";

const drivers: { value: ConsumptionDimension; label: string }[] = [
  { value: "Feature", label: "Feature" }, { value: "ScenarioName", label: "Scenario" },
  { value: "resource", label: "Resource instance" }, { value: "Channel", label: "Channel" },
  { value: "ToolUsed", label: "Tool" }, { value: "LLMModel", label: "Model" },
  { value: "KnowledgeSources", label: "Knowledge source" },
];

export function ConsumptionFamily({ rows, inventory, family, metric, filter, onChange, onDrill, onReport, report, stageLabels, onStageLabels, grain = "day", showDetails = true }: {
  rows: readonly ConsumptionRow[]; inventory?: ConsumptionInventory; family: string; metric: ConsumptionMetric;
  filter: ConsumptionFilter; onChange: (patch: Partial<ConsumptionFilter>) => void;
  onDrill: (patch: ConsumptionFilter) => void; report: ReconciledCreditReport;
  stageLabels: Readonly<Record<string, string>>; onStageLabels: (labels: Record<string, string>) => void;
  grain?: ConsumptionGrain; showDetails?: boolean;
  onReport?: () => void;
}) {
  const styles = useCreditStyles(), stagesId = useId();
  const [page, setPage] = useState(0);
  const [driverLimit, setDriverLimit] = useState(25);
  const [dimension, setDimension] = useState<ConsumptionDimension>("Feature");
  const environments = useMemo(() => consumptionFamilyEnvironments(rows, inventory, family), [rows, inventory, family]);
  const selectedIds = filter.environmentIds ?? environments.map((env) => env.id);
  const analysis = useMemo(() => {
    const selected = filterConsumptionRows(rows, { ...filter, family });
    const range = consumptionRange(report.rows, filter);
    const monthly = consumptionTimeline(selected, report.rows, range, "month");
    const matrix = environments.filter((env) => (!filter.environmentIds || filter.environmentIds.includes(env.id))
      && (!filter.environmentId || filter.environmentId === env.id)).map((env) => {
      const envRows = selected.filter((row) => row.source.environmentId === env.id);
      return {
        env, rows: envRows,
        total: envRows.length ? metricValue(totalConsumption(envRows), metric) : null,
        monthly: new Map(consumptionTimeline(envRows, report.rows, range, "month").map((bucket) => [bucket.key, bucket])),
        daily: consumptionTimeline(envRows, report.rows, range, grain),
      };
    });
    const domain: [number, number] = [0, 1];
    for (const row of matrix) for (const bucket of row.daily) {
      const value = (metric === "billed" ? bucket.first : metric === "nonbilled" ? bucket.second : bucket.total) ?? 0;
      domain[0] = Math.min(domain[0], value); domain[1] = Math.max(domain[1], value);
    }
    return {
      selected, monthly, matrix, totals: totalConsumption(selected),
      daily: consumptionTimeline(selected, report.rows, range, grain),
      environments: groupConsumption(selected, "environment", metric),
      groups: groupConsumption(selected, dimension, metric),
      domain,
    };
  }, [rows, filter, family, report, environments, metric, dimension, grain]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(analysis.matrix.length / 6) - 1));
  const visible = analysis.matrix.slice(currentPage * 6, (currentPage + 1) * 6);
  const focused = environments.find((env) => env.id === filter.environmentId);
  function changeEnvironment(id: string, checked: boolean) {
    onChange({
      environmentIds: checked ? [...new Set([...selectedIds, id])] : selectedIds.filter((value) => value !== id),
      environmentId: undefined, resourceKey: undefined,
    });
    setPage(0);
  }
  function inspect(id: string) { onChange({ environmentId: id, resourceKey: undefined }); setPage(0); }
  return <section className={styles.root} aria-label="Agent deployment comparison">
    <Text as="h3" size={500} weight="semibold">Deployment comparison</Text>
    {onReport && <Button className={styles.button} onClick={onReport}>Create maker report</Button>}
    <Text className={styles.muted}>Current schema: {family}</Text>
    {showDetails && <Disclosure summary={"About identity and temporary labels"}>
      <Text className={styles.coverage}>Exact environment + resource ID matches connect this report to current agent schemas. Matching schemas are family candidates, not a verified ALM pipeline. Current identity is applied to historical usage; missing activity does not prove deployment absence.</Text>
      {inventory && <Text as="p" size={200}>Inventory loaded {inventory.loadedAt}. Selections and labels are temporary; labels do not establish development effort, runtime or historical stage.</Text>}
    </Disclosure>}
    <Disclosure open summary={<>Environments: {environments.filter((env) => selectedIds.includes(env.id)).length} of {environments.length} selected</>}>
    <div className={styles.list}>
    <div className={styles.row}>
      <Button onClick={() => { onChange({ environmentIds: undefined, environmentId: undefined, resourceKey: undefined }); setPage(0); }}>Select all environments</Button>
      <Button onClick={() => onChange({ environmentIds: [], environmentId: undefined, resourceKey: undefined })}>Clear environment selection</Button>
      <Button onClick={() => {
        onChange({ environmentIds: undefined, environmentId: undefined, resourceKey: undefined });
        onStageLabels({}); setPage(0);
      }}>Reset comparison</Button>
    </div>
    <fieldset className={styles.environmentList}>
      <legend>Environments in this comparison</legend>
      <datalist id={stagesId}>{["Dev", "Test", "UAT", "Prod"].map((stage) => <option key={stage} value={stage} />)}</datalist>
      {environments.map((env) => <div key={env.id} className={styles.environment}>
        <div className={styles.list}>
          <Checkbox label={env.name} checked={selectedIds.includes(env.id)} onChange={(_, data) => changeEnvironment(env.id, data.checked === true)} />
          <Text size={200} className={styles.muted}>{env.id}</Text>
        </div>
        <Field label={`Temporary stage for ${env.name}`}>
          <Input list={stagesId} placeholder="Optional" value={stageLabels[env.id] || ""} maxLength={60}
            onChange={(_, data) => onStageLabels({ ...stageLabels, [env.id]: data.value })} />
        </Field>
        <Button disabled={!selectedIds.includes(env.id)} onClick={() => inspect(env.id)} aria-label={`Inspect ${env.name}`}>Inspect environment</Button>
      </div>)}
    </fieldset>
    </div>
    </Disclosure>
    {focused && <div className={styles.row}>
      <Text weight="semibold">Focused environment: {focused.name}{stageLabels[focused.id] ? ` (${stageLabels[focused.id]})` : ""}</Text>
      <Button onClick={() => onChange({ environmentId: undefined, resourceKey: undefined })}>Back to selected environments</Button>
    </div>}
    {!selectedIds.length ? <Text role="status">Choose at least one environment to compare. An empty selection is not zero consumption.</Text>
      : !analysis.selected.length ? <Text role="status">No reported activity for these selected environments and filters. Inventory presence does not establish zero usage. Adjust the selection or reporting filters.</Text>
      : <>
        <div className={styles.row} aria-label="Selected deployment credits">
          <Text>Billed credits: <strong>{creditAmount(analysis.totals.first)}</strong></Text>
          <Text>Nonbilled credits: <strong>{creditAmount(analysis.totals.second)}</strong></Text>
          <Text>Total reported credits: <strong>{creditAmount(analysis.totals.total)}</strong></Text>
        </div>
        <Text as="h4" size={400} weight="semibold">{grain === "day" ? "Daily" : grain === "week" ? "Weekly" : "Monthly"} consumption</Text>
        <ConsumptionLine buckets={analysis.daily} metric={metric} funding={false} />
        <Text as="h4" size={400} weight="semibold">Consumption by selected environment</Text>
        <ConsumptionRanking groups={rankedChartGroups(analysis.environments)} metric={metric} funding={false}
          onSelect={(group) => { if (group.key !== "__other__") inspect(group.key); }} />
      </>}
    {!!selectedIds.length && <>
      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Agent family activity matrix scroll area">
        <table className={styles.table}><caption>Monthly reported activity by environment</caption>
          <thead><tr><th>Environment / temporary stage</th><th>Selected metric total</th>{analysis.monthly.map((bucket) => <th key={bucket.key}>{bucket.label}{bucket.partial ? " *" : ""}</th>)}</tr></thead>
          <tbody>{visible.map((row) => <tr key={row.env.id}>
            <th><Button appearance="subtle" className={styles.button} onClick={() => inspect(row.env.id)}>{row.env.name}</Button>
              {stageLabels[row.env.id] && <div>{stageLabels[row.env.id]}</div>}</th>
            <td>{creditAmount(row.total)}</td>
            {analysis.monthly.map((bucket) => {
              const value = row.monthly.get(bucket.key);
              return <td key={bucket.key}>{value?.total == null ? "No reported activity" :
                <Button appearance="subtle" onClick={() => onDrill({
                  family, environmentId: row.env.id, resourceKey: undefined, startDate: bucket.key,
                  endDate: new Date(Date.UTC(Number(bucket.key.slice(0, 4)), Number(bucket.key.slice(5, 7)), 0)).toISOString().slice(0, 10),
                })}>{creditAmount(metric === "billed" ? value.first : metric === "nonbilled" ? value.second : value.total)}</Button>}</td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <Text size={200} className={styles.muted}>* Partial report-day coverage, not proof of complete resource reporting. Matrix cells drill into that environment and month. Missing activity is not zero.</Text>
      <div className={styles.row}>
        <Button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous family environments</Button>
        <Text>Page {currentPage + 1} of {Math.max(1, Math.ceil(analysis.matrix.length / 6))}</Text>
        <Button disabled={(currentPage + 1) * 6 >= analysis.matrix.length} onClick={() => setPage(currentPage + 1)}>Next family environments</Button>
      </div>
      <Disclosure summary={"Separate environment charts"}>
        <Text size={200}>The six environments on this matrix page use the same vertical scale. Gaps remain unknown; each chart includes its values and report-day coverage.</Text>
        <div className={styles.comparisonGrid}>{visible.map((row) => <section key={row.env.id} className={styles.list} aria-label={`Daily comparison: ${row.env.name}`}>
          <Text as="h4" weight="semibold">{row.env.name}{stageLabels[row.env.id] ? ` (${stageLabels[row.env.id]})` : ""}</Text>
          {row.rows.length ? <ConsumptionLine buckets={row.daily} metric={metric} funding={false} domain={analysis.domain} /> : <Text>No reported activity</Text>}
        </section>)}</div>
      </Disclosure>
    </>}
    {!!analysis.selected.length && <>
      <Field label="Deployment breakdown by"><Select value={dimension} onChange={(_, data) => {
        if (drivers.some((driver) => driver.value === data.value)) { setDimension(data.value as ConsumptionDimension); setDriverLimit(25); }
      }}>{drivers.map((driver) => <option key={driver.value} value={driver.value}>{driver.label}</option>)}</Select></Field>
      <CreditChartView label="Deployment drivers" chart={<ConsumptionRanking groups={rankedChartGroups(analysis.groups)} metric={metric} funding={false} />} table={<>
      <div className={styles.tableWrap} role="region" tabIndex={0} aria-label="Deployment drivers scroll area">
        <table className={styles.table}><caption>Selected deployment drivers</caption>
          <thead><tr><th>Reported value</th><th>Billed credits</th><th>Nonbilled credits</th><th>Total credits</th></tr></thead>
          <tbody>{analysis.groups.slice(0, driverLimit).map((group) => <tr key={group.key}>
            <td>{group.label}{group.detail && <div className={styles.muted}>{group.detail}</div>}</td>
            <td>{creditAmount(group.first)}</td><td>{creditAmount(group.second)}</td><td>{creditAmount(group.total)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {driverLimit < analysis.groups.length && <Button className={styles.button} onClick={() => setDriverLimit(driverLimit + 25)}>Show more deployment drivers</Button>}
      </>} />
      <CreditReportRows rows={analysis.selected} report={report} />
    </>}
  </section>;
}
