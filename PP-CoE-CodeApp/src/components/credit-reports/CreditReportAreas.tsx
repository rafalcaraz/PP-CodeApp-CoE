import { Disclosure } from "../../shared/ui/Disclosure";
import { Text } from "@fluentui/react-components";
import { creditReportAreas, type CreditReport } from "../../shared/credit-reports";
import { useCreditStyles } from "./styles";

export function CreditReportAreas({ report, inline = false }: { report: Pick<CreditReport, "name" | "columns" | "rows">; inline?: boolean }) {
  const styles = useCreditStyles();
  const funding = report.name === "BillingDetailsPerEnvironment";
  const content = <div className={styles.root}>
      <Text>{funding
        ? "BilledDate: capacity-pack and PAYG consumption by environment. Funding cannot be attributed directly to a resource, feature or model."
        : "ConsumptionDate: billed and nonbilled credits by environment and resource. Product, feature and scenario describe reported usage, not verified resource type or deployment lineage."}</Text>
      <Text size={200}>Availability covers all loaded report rows before analysis filters, not share of credits or completeness. Missing values stay Not reported in breakdowns.</Text>
      <div className={styles.tableWrap} role="region" aria-label="Report field availability scroll area" tabIndex={0}>
        <table className={styles.table}>
          <caption>{funding ? "Funding" : "Consumption"} report areas</caption>
          <thead><tr><th>Area / source column</th><th>Available rows</th><th>What it tells you</th></tr></thead>
          <tbody>{creditReportAreas(report.name, report.columns, report.rows).map((area) => <tr key={area.column}>
            <th>{area.label}<div className={styles.sourceColumn}>{area.column}</div></th>
            <td>{!area.present ? "Column not supplied" : `${area.populated} / ${area.rows}`}</td>
            <td>{area.meaning}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <Text size={200}>Inventory enrichment is an explicit current-identity match, not historical proof. Agent schemas can suggest cross-environment families. AppStudio resources can match managed-app inventory; other flow/app identities are not inferred from names. Per-run, per-user and token-level usage are not provided here.</Text>
      <Text size={200}>Credits are not monetary spend or ROI. Nonbilled credits do not establish savings. The two report perspectives must not be added together.</Text>
    </div>;
  return inline ? content : <Disclosure summary={<>Report areas and available detail: {funding ? "Environment funding" : "Resource consumption"}</>}>

    {content}
  </Disclosure>;
}
