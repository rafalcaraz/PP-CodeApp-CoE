import { useId } from "react";
import { Text, tokens } from "@fluentui/react-components";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { consumptionPercentages, creditAmount, creditLabels, type ConsumptionBucket, type ConsumptionMetric, type ConsumptionTotal } from "../../shared/credit-reports";
import { useCreditStyles as useCostStyles } from "./styles";
import { CreditChartView } from "./CreditChartView";

export function ConsumptionLine({ buckets, metric, funding, rolling = false, domain }: {
  buckets: readonly ConsumptionBucket[]; metric: ConsumptionMetric; funding: boolean; rolling?: boolean; domain?: [number, number];
}) {
  const styles = useCostStyles(), labels = creditLabels(funding);
  const key = metric === "billed" ? "first" : metric === "nonbilled" ? "second" : "total";
  const label = metric === "billed" ? labels.first : metric === "nonbilled" ? labels.second : "Reported credits";
  return <section className={styles.list} aria-label={rolling ? "Rolling 30-day credit trend" : "Credit line trend"}>
    <CreditChartView label={rolling ? "Rolling credit trend" : "Credit trend"} chart={<div className={styles.chart} role="img" aria-label={`${label} over UTC dates`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={buckets.map((bucket) => ({ ...bucket, label: `${bucket.label}${bucket.partial ? " *" : ""}` }))}
          margin={{ left: 8, right: 16, bottom: 8, top: 8 }} accessibilityLayer>
          <CartesianGrid stroke={tokens.colorNeutralStroke2} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" minTickGap={24} tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} domain={domain} />
          <Tooltip formatter={(value) => [`${creditAmount(typeof value === "number" ? value : null)} credits`, label]} />
          <Line dataKey={key} name={label} type="linear" stroke={tokens.colorBrandForeground1} strokeWidth={2}
            connectNulls={false} dot={buckets.length <= 90 ? { r: 3 } : false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>} table={<>
      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Credit line values scroll area">
        <table className={styles.table}><caption>{rolling ? "Rolling 30-day credits" : "Credit line values"}</caption>
          <thead><tr><th>{rolling ? "Window (UTC)" : "Period (UTC)"}</th><th>{labels.first}</th><th>{labels.second}</th><th>Total credits</th><th>Reported / calendar days</th></tr></thead>
          <tbody>{buckets.map((bucket) => <tr key={bucket.key}>
            <td>{bucket.windowStart ? `${bucket.windowStart} - ${bucket.key}` : bucket.label}{bucket.partial ? " (partial)" : ""}</td>
            <td>{creditAmount(bucket.first)}</td><td>{creditAmount(bucket.second)}</td><td>{creditAmount(bucket.total)}</td><td>{bucket.reportedDays} / {bucket.calendarDays}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>} />
    {rolling && <Text className={styles.muted}>Trailing 30 calendar days. * Incomplete report-day coverage.</Text>}
  </section>;
}

export function ConsumptionTrend({ buckets, metric, funding, share = false, compact = false }: {
  buckets: readonly ConsumptionBucket[]; metric: ConsumptionMetric; funding: boolean; share?: boolean; compact?: boolean;
}) {
  const styles = useCostStyles(), id = useId(), labels = creditLabels(funding);
  const chartRows = buckets.map((bucket) => {
    const [first, second] = share ? consumptionPercentages(bucket.first, bucket.second) : [bucket.first, bucket.second];
    return { ...bucket, label: `${bucket.label}${bucket.partial ? " *" : ""}`, first, second };
  });
  return <section className={styles.list} aria-labelledby={compact ? undefined : id} aria-label={compact ? "Credit consumption trend" : undefined}>
    {!compact && <Text as="h3" id={id} size={400} weight="semibold">{share ? "Consumption mix over time" : "Consumption over time"}</Text>}
    <CreditChartView label="Consumption timeline" chart={<div className={styles.chart} role="img" aria-label="Consumption timeline">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartRows} stackOffset="sign" margin={{ left: 8, right: 16, bottom: 8, top: 8 }} accessibilityLayer>
          <CartesianGrid stroke={tokens.colorNeutralStroke2} strokeDasharray={compact ? "3 3" : undefined} vertical={false} />
          <XAxis dataKey="label" minTickGap={28} tick={{ fontSize: 13 }} /><YAxis width={72} tick={{ fontSize: 13 }}
            domain={share ? [0, 100] : undefined} ticks={share ? [0, 25, 50, 75, 100] : undefined}
            allowDataOverflow={share} tickFormatter={share ? (value: number) => `${Math.round(value)}%` : undefined} />
          <Tooltip formatter={(value) => [`${creditAmount(typeof value === "number" ? value : null)}${share ? "%" : " credits"}`]} />
          <Legend wrapperStyle={compact ? { fontSize: 11 } : undefined} />
          {metric !== "nonbilled" && <Bar dataKey="first" name={compact ? funding ? "Capacity pack" : "Billed" : labels.first} stackId="credits" fill={tokens.colorBrandBackground} isAnimationActive={false} />}
          {metric !== "billed" && <Bar dataKey="second" name={compact ? funding ? "PAYG" : "Nonbilled" : labels.second} stackId="credits" fill={tokens.colorPalettePurpleForeground2} isAnimationActive={false} />}
        </BarChart>
      </ResponsiveContainer>
    </div>} table={<>
      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Timeline values scroll area">
        <table className={styles.table}><caption>Consumption timeline in credits</caption>
          <thead><tr><th>Period (UTC)</th><th>{labels.first}</th><th>{labels.second}</th>{share && <><th>{labels.first} %</th><th>{labels.second} %</th></>}<th>Reported / calendar days</th></tr></thead>
          <tbody>{buckets.map((bucket, index) => <tr key={bucket.key}><td>{bucket.label}{bucket.partial ? " (partial)" : ""}</td>
            <td>{creditAmount(bucket.first)}</td><td>{creditAmount(bucket.second)}</td>
            {share && <><td>{chartRows[index].first === null ? "Not reported" : `${creditAmount(chartRows[index].first)}%`}</td>
              <td>{chartRows[index].second === null ? "Not reported" : `${creditAmount(chartRows[index].second)}%`}</td></>}
            <td>{bucket.reportedDays} / {bucket.calendarDays}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>} />
  </section>;
}

export function ConsumptionRanking({ groups, metric, funding, onSelect, compact = false }: {
  groups: readonly ConsumptionTotal[]; metric: ConsumptionMetric; funding: boolean; onSelect?: (group: ConsumptionTotal) => void; compact?: boolean;
}) {
  const styles = useCostStyles(), labels = creditLabels(funding);
  return <div className={compact ? styles.chartHost : styles.rankingChart} role="img" aria-label={onSelect ? "Ranked credit consumption; select a bar or switch to Table to drill down" : "Ranked credit consumption"}>
    <ResponsiveContainer width="100%" height={compact ? Math.max(220, groups.length * 36 + 48) : "100%"}>
      <BarChart data={[...groups]} stackOffset="sign" layout="vertical" margin={{ left: 8, right: 24 }} accessibilityLayer>
        <CartesianGrid stroke={tokens.colorNeutralStroke2} strokeDasharray={compact ? "3 3" : undefined} horizontal={false} />
        <XAxis type="number" tick={{ fontSize: compact ? 11 : 12 }} /><YAxis type="category" dataKey="label" width={compact ? 130 : 150} tick={{ fontSize: compact ? 11 : 12 }} tickFormatter={(value: string) => value.length > 23 ? `${value.slice(0, 22)}...` : value} />
        <Tooltip formatter={(value) => [`${creditAmount(typeof value === "number" ? value : null)} credits`]} /><Legend wrapperStyle={compact ? { fontSize: 11 } : undefined} />
        {metric !== "nonbilled" && <Bar dataKey="first" name={compact ? funding ? "Capacity pack" : "Billed" : labels.first} stackId="credits" fill={tokens.colorBrandBackground}
          isAnimationActive={false} onClick={onSelect ? (_, index) => { if (groups[index]) onSelect(groups[index]); } : undefined} />}
        {metric !== "billed" && <Bar dataKey="second" name={compact ? funding ? "PAYG" : "Nonbilled" : labels.second} stackId="credits" fill={tokens.colorPalettePurpleForeground2}
          isAnimationActive={false} onClick={onSelect ? (_, index) => { if (groups[index]) onSelect(groups[index]); } : undefined} />}
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
