import { Disclosure } from "../../../shared/ui/Disclosure";
import { useMemo, useState } from "react";
import {
  Badge, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Spinner, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import { ErrorPane } from "../../../components/Status";
import { formatApiError } from "../../../shared/api-explorer/schema";
import { creditAmount, useCreditReportCaptures, type ConsumptionGrain, type ConsumptionInventory, type ReconciledCreditReport, type ReportRange } from "../../../shared/credit-reports";
import { buildAgentReport, discoverReportMembers, initialReportMembers, membershipLabel, searchReportMembers,
  type AgentReport, type AgentReportMember, type AgentReportSelection } from "./model";

const useStyles = makeStyles({
  surface: { width: "min(960px, calc(100vw - 32px))", maxWidth: "calc(100vw - 32px)", maxHeight: "calc(100dvh - 32px)" },
  content: { overflowY: "auto", maxHeight: "65dvh", paddingInlineEnd: tokens.spacingHorizontalS },
  stack: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM },
  steps: { display: "flex", flexWrap: "wrap", gap: tokens.spacingHorizontalL, margin: 0, padding: 0, listStyle: "none", color: tokens.colorNeutralForeground2,
    "& [aria-current=step]": { color: tokens.colorBrandForeground1, fontWeight: tokens.fontWeightSemibold } },
  results: { maxHeight: "260px", overflowY: "auto", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS },
  member: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS, paddingBlock: tokens.spacingVerticalS, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, overflowWrap: "anywhere" },
  secondary: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase300, overflowWrap: "anywhere" },
  fields: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: tokens.spacingHorizontalL },
  summary: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: tokens.spacingVerticalM, margin: 0,
    "& dd": { margin: 0, fontVariantNumeric: "tabular-nums", fontWeight: tokens.fontWeightSemibold } },
  resultButton: { justifyContent: "flex-start", textAlign: "left", whiteSpace: "normal" },
});

export function AgentReportDialog({ report, inventory, initialKey, initialSchema, environmentIds, range, grain, onClose }: {
  report: ReconciledCreditReport; inventory?: ConsumptionInventory; initialKey: string; initialSchema: string;
  environmentIds?: readonly string[]; range: ReportRange | null; grain: ConsumptionGrain; onClose: () => void;
}) {
  const styles = useStyles();
  const captures = useCreditReportCaptures();
  const catalog = useMemo(() => discoverReportMembers(report, inventory), [report, inventory]);
  const [selection, setSelection] = useState<AgentReportSelection>(() => {
    const members = initialReportMembers(catalog, initialKey, initialSchema);
    const keys = new Set(members.map((member) => member.key));
    const environments = catalog.filter((member) => keys.has(member.key)).map((member) => member.environmentKey);
    return { scopeKey: report.scopeKey, title: catalog.find((member) => member.key === initialKey)?.name || initialSchema || "Agent consumption",
      schemaName: initialSchema, members, environmentKeys: [...new Set(environments.filter((key) => !environmentIds || environmentIds.includes(key)))],
      startDate: range?.startDate || "", endDate: range?.endDate || "", grain };
  });
  const [step, setStep] = useState(0), [query, setQuery] = useState(""), [manualQuery, setManualQuery] = useState("");
  const [resultLimit, setResultLimit] = useState(25);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [downloaded, setDownloaded] = useState(false);
  const [review, setReview] = useState<AgentReport>();
  const revision = JSON.stringify([report.scopeKey, report.daySources, report.loadedAt, report.rows.length, inventory?.loadedAt]);
  const [originalRevision] = useState(revision);
  const stale = revision !== originalRevision;
  const selectedKeys = new Set(selection.members.map((member) => member.key));
  const selectedMembers = catalog.filter((member) => selectedKeys.has(member.key));
  const environments = [...new Map(selectedMembers.map((member) => [member.environmentKey, member.environmentName])).entries()];
  const results = searchReportMembers(catalog, query);
  const manualResults = searchReportMembers(catalog.filter((member) => !selectedKeys.has(member.key) && member.hasReportedRows), manualQuery);
  function choose(member: AgentReportMember) {
    const members = initialReportMembers(catalog, member.key, member.schemaName), keys = new Set(members.map((entry) => entry.key));
    setSelection({ ...selection, title: member.name, schemaName: member.schemaName, members,
      environmentKeys: [...new Set(catalog.filter((entry) => keys.has(entry.key)).map((entry) => entry.environmentKey))] });
    setQuery(""); setError("");
  }
  function add(member: AgentReportMember) {
    setSelection({ ...selection, members: [...selection.members, { key: member.key, basis: "manual" }],
      environmentKeys: [...new Set([...selection.environmentKeys, member.environmentKey])] });
    setManualQuery(""); setError("");
  }
  function remove(key: string) {
    const members = selection.members.filter((member) => member.key !== key);
    const remaining = new Set(catalog.filter((member) => members.some((item) => item.key === member.key)).map((member) => member.environmentKey));
    setSelection({ ...selection, members, environmentKeys: selection.environmentKeys.filter((env) => remaining.has(env)) });
  }
  function next() {
    setError("");
    if (!selection.members.length) { setError("Choose an agent or add a reported entry."); return; }
    if (step === 0) { setStep(1); return; }
    try { setReview(buildAgentReport(report, inventory, selection, new Date().toISOString(), captures)); setStep(2); }
    catch (reason) { setError(formatApiError(reason)); }
  }
  async function download() {
    if (!review || stale) return;
    setBusy(true); setError(""); setDownloaded(false);
    try {
      const { downloadAgentWorkbook } = await import("./workbook");
      await downloadAgentWorkbook(review);
      setDownloaded(true);
    } catch (reason) { setError(formatApiError(reason)); }
    finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
    <DialogSurface className={styles.surface}><DialogBody>
      <DialogTitle>Create maker report</DialogTitle>
      <DialogContent className={styles.content}><div className={styles.stack}>
        <nav aria-label="Maker report steps"><ol className={styles.steps}>
          {["Agent and members", "Environments and dates", "Review and download"].map((label, index) =>
            <li key={label} aria-current={index === step ? "step" : undefined}>{label}</li>)}
        </ol></nav>
        {stale && <ErrorPane title="Report inputs changed" message="Reports or current inventory changed while this report was open. Close it and start again to review the latest selection." />}
        {error && <ErrorPane title="Maker report unavailable" message={error} />}
        {step === 0 && <>
          <Field label="Find agent by name, schema or ID"><Input value={query} type="search" onChange={(_, data) => { setQuery(data.value); setResultLimit(25); }} /></Field>
          {!inventory && <Text className={styles.secondary}>Report names and IDs are searchable. To discover current schemas and family candidates, close this dialog and use Enrich with inventory.</Text>}
          {(query.trim() || !selection.members.length) && <div className={styles.stack}>
            <Text>{results.length} matching entries</Text>
            <div className={styles.results} aria-label="Agent search results">
              {results.slice(0, resultLimit).map((member) => <Button className={styles.resultButton} key={member.key} onClick={() => choose(member)}>
                <span>{member.name} · {member.environmentName}<br /><span className={styles.secondary}>
                  {member.currentName && member.currentName !== member.name ? `${member.currentName} · ` : ""}{member.schemaName || "Schema not resolved"} · {member.resourceId || "ID not reported"}
                </span></span>
              </Button>)}
            </div>
            {results.length > resultLimit && <Button onClick={() => setResultLimit(resultLimit + 25)}>Show more agent results</Button>}
          </div>}
          {selection.schemaName && <Text>Current-schema candidate: <strong>{selection.schemaName}</strong></Text>}
          <section aria-label="Selected report members" className={styles.stack}>
            <Text as="h3" weight="semibold">Report members ({selectedMembers.length})</Text>
            {selectedMembers.map((member) => <div key={member.key} className={styles.member}>
              <Checkbox checked label={`${member.name} · ${member.environmentName}`} onChange={() => remove(member.key)} />
              <div className={styles.row}><Badge appearance="tint">{membershipLabel[selection.members.find((item) => item.key === member.key)!.basis]}</Badge>
                <Text className={styles.secondary}>{member.identity}</Text></div>
              <Text className={styles.secondary}>{member.environmentId || "Environment ID not reported"} · {member.resourceId || "Resource ID not reported"}</Text>
            </div>)}
          </section>
          <Disclosure summary={"Add historical or unmatched reported entries"}><div className={styles.stack}>
            <Text className={styles.secondary}>These are operator-added members, not verified family matches. Search stays within this report's tenant scope.</Text>
            <Field label="Find a reported entry to add"><Input type="search" value={manualQuery} onChange={(_, data) => { setManualQuery(data.value); setResultLimit(25); }} /></Field>
            {manualQuery.trim() && <>
              <Text>{manualResults.length} reported entries available</Text>
              <div className={styles.results}>{manualResults.slice(0, resultLimit).map((member) =>
                <Button className={styles.resultButton} key={member.key} onClick={() => add(member)}>Add {member.name} · {member.environmentName} · {member.resourceId || "ID not reported"}</Button>)}</div>
              {manualResults.length > resultLimit && <Button onClick={() => setResultLimit(resultLimit + 25)}>Show more reported entries</Button>}
            </>}
          </div></Disclosure>
          <Text className={styles.secondary}>Matching schemas suggest a family, not verified deployment lineage. Missing current matches do not establish deletion.</Text>
        </>}
        {step === 1 && <>
          <Field label="Report title"><Input value={selection.title} maxLength={160} onChange={(_, data) => setSelection({ ...selection, title: data.value })} /></Field>
          <div className={styles.fields}>
            <Field label="Report from UTC"><Input type="date" value={selection.startDate} onChange={(_, data) => setSelection({ ...selection, startDate: data.value })} /></Field>
            <Field label="Report through UTC"><Input type="date" value={selection.endDate} onChange={(_, data) => setSelection({ ...selection, endDate: data.value })} /></Field>
          </div>
          <fieldset><legend>Environments to include</legend><div className={styles.stack}>
            <div className={styles.row}><Button onClick={() => setSelection({ ...selection, environmentKeys: environments.map(([key]) => key) })}>Select all</Button>
              <Button onClick={() => setSelection({ ...selection, environmentKeys: [] })}>Clear selection</Button></div>
            {environments.map(([key, name]) => <Checkbox key={key} label={`${name} · ${key}`} checked={selection.environmentKeys.includes(key)}
              onChange={(_, data) => setSelection({ ...selection, environmentKeys: data.checked
                ? [...selection.environmentKeys, key] : selection.environmentKeys.filter((env) => env !== key) })} />)}
          </div></fieldset>
          <Text>Includes all activity for these members, environments and dates. Discovery search and feature/channel filters will not reduce the export.</Text>
        </>}
        {step === 2 && review && <>
          <Text as="h3" weight="semibold">{review.selection.title}</Text>
          <Text>{review.selection.startDate} through {review.selection.endDate} UTC</Text>
          <dl className={styles.summary}>
            <dt>Billed credits</dt><dd>{creditAmount(review.totals.first)}</dd><dt>Nonbilled credits</dt><dd>{creditAmount(review.totals.second)}</dd>
            <dt>Total credits</dt><dd>{creditAmount(review.totals.total)}</dd><dt>Report rows</dt><dd>{review.rows.length.toLocaleString()}</dd>
          </dl>
          <section className={styles.stack} aria-label="Members included in download">
            <Text weight="semibold">{review.members.length} members across {review.environments.length} environments</Text>
            {review.members.map((member) => <Text key={member.key}>{member.name} · {member.environmentName} · {membershipLabel[member.basis]}</Text>)}
          </section>
          <Text>Excel sheets: Summary, Members, Environments, Trends, Usage breakdowns, Source rows, Sources and notes.</Text>
          <Text className={styles.secondary}>Includes selected original source cells and identifiers. Review before sharing. Missing activity is not zero; credits are not currency.</Text>
          {downloaded && <Text role="status">Excel download started. Your report selection is unchanged.</Text>}
        </>}
        {busy && <Spinner label="Preparing Excel workbook..." />}
      </div></DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        {step > 0 && <Button disabled={busy} onClick={() => { setStep(step - 1); setError(""); setDownloaded(false); }}>Back</Button>}
        {step < 2 ? <Button appearance="primary" disabled={stale} onClick={next}>{step === 0 ? "Choose environments and dates" : "Review maker report"}</Button>
          : <Button appearance="primary" disabled={busy || stale} onClick={() => void download()}>Download Excel</Button>}
      </DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>;
}
