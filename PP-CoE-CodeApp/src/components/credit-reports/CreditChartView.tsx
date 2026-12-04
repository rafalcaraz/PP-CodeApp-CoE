import { useId, useState, type ReactNode } from "react";
import { Tab, TabList } from "@fluentui/react-components";
import { useCreditStyles } from "./styles";

export function CreditChartView({ label, chart, table }: { label: string; chart: ReactNode; table: ReactNode }) {
  const styles = useCreditStyles();
  const [view, setView] = useState("chart");
  const id = useId();
  return <section className={styles.list} aria-label={label}>
    <TabList size="small" aria-label={`${label} display`} selectedValue={view}
      onTabSelect={(_, data) => setView(data.value === "table" ? "table" : "chart")}>
      <Tab id={`${id}-chart`} aria-controls={id} value="chart">Chart</Tab><Tab id={`${id}-table`} aria-controls={id} value="table">Table</Tab>
    </TabList>
    <div role="tabpanel" id={id} aria-labelledby={`${id}-${view}`}>
      {view === "chart" ? chart : <div className={styles.values}>{table}</div>}
    </div>
  </section>;
}
