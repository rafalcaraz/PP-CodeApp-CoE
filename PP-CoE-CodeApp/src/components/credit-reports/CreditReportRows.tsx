import { useState } from "react";
import { Button, Text } from "@fluentui/react-components";
import type { ConsumptionRow, ReconciledCreditReport } from "../../shared/credit-reports";
import { useCreditStyles } from "./styles";

export function CreditReportRows({ rows, report }: { rows: readonly ConsumptionRow[]; report: ReconciledCreditReport }) {
  const styles = useCreditStyles();
  const [open, setOpen] = useState(false), [page, setPage] = useState(0);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / 25) - 1));
  return <section className={styles.list} aria-label="Original report evidence">
    <Button className={styles.button} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide original rows" : "Inspect original rows"}</Button>
    {open && <>
      <Text>Original CSV cells for this selection, without display rounding. Winning capture identifies the newest loaded file for each UTC day.</Text>
      <div className={styles.tableWrap} role="region" tabIndex={0} aria-label="Original report rows scroll area">
        <table className={styles.table}><caption>Original reported rows</caption>
          <thead><tr>{report.columns.map((column) => <th key={column}>{column}</th>)}<th>Winning capture</th></tr></thead>
          <tbody>{rows.slice(currentPage * 25, (currentPage + 1) * 25).map((row, index) => <tr key={index}>
            {report.columns.map((column) => <td key={column}>{row.source.cells[column] || "Not reported"}</td>)}
            <td>{report.daySources[row.source.date]}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className={styles.row}>
        <Button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous original rows</Button>
        <Text>Page {currentPage + 1} of {Math.max(1, Math.ceil(rows.length / 25))}</Text>
        <Button disabled={(currentPage + 1) * 25 >= rows.length} onClick={() => setPage(currentPage + 1)}>Next original rows</Button>
      </div>
    </>}
  </section>;
}
