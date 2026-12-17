import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Field, Input, Text, makeStyles, tokens } from "@fluentui/react-components";
import { ResourceTable, type ViewColumn } from "../../../shared/resource-table";
import { downloadCsv } from "../../../utils/csv";
import { exceptionCsv, groupMakerResources, identityExceptions, identityIssue, makerRole, resolveMakerIds, type IdentityOutcome, type MakerAppearance } from "./discovery";
import { OutreachQueue } from "./OutreachQueue";
import { ResourceInspector } from "./ResourceProperties";
import type { ResearchResource } from "./model";
import type { ResearchViews } from "./resourceColumns";
import type { ResearchFollowupDefaults } from "../../../data/savedQueries";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", gap: tokens.spacingHorizontalM },
});
export function MakerReview({ resources, columnViews, runId, environmentScope, onNotice, onError, defaultDraft, visible = true }: {
  resources: ResearchResource[]; columnViews: ResearchViews; runId: string; environmentScope: string;
  onNotice: (text: string) => void; onError: (text: string) => void;
  defaultDraft?: ResearchFollowupDefaults;
  visible?: boolean;
}) {
  const styles = useStyles();
  const groups = useMemo(() => groupMakerResources(resources), [resources]);
  const [results, setResults] = useState(new Map<string, IdentityOutcome>());
  const [prepared, setPrepared] = useState(false), [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(""), [selected, setSelected] = useState<string>();
  const [inspected, setInspected] = useState<ResearchResource>();
  const generation = useRef(0), busyRef = useRef(false);
  useEffect(() => () => { generation.current++; }, []);
  const resolve = async (ids: string[]) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setPrepared(true);
    const version = ++generation.current;
    setResults((previous) => { const next = new Map(previous); ids.forEach((id) => next.set(id, { status: "pending" })); return next; });
    try {
      await resolveMakerIds(ids, (id, outcome) => setResults((previous) => new Map(previous).set(id, outcome)), () => version !== generation.current);
    } finally { if (version === generation.current) { busyRef.current = false; setBusy(false); } }
  };
  const retry = groups.filter((group) => ["pending", "failed"].includes(results.get(group.id)?.status ?? "pending")).map((group) => group.id);
  const exceptions = prepared ? identityExceptions(resources, groups, results) : [];
  const name = (id: string) => { const result = results.get(id); return result?.status === "found" ? result.user.displayName : id; };
  const rows = groups.filter((group) => `${group.id} ${name(group.id)}`.toLowerCase().includes(search.toLowerCase()));
  const columns: ViewColumn<MakerAppearance>[] = [
    { id: "maker", label: "Maker", value: (group) => name(group.id), render: (group) => <Button onClick={() => { setSelected(group.id); setInspected(undefined); }}>{name(group.id)}</Button> },
    { id: "id", label: "Object GUID", value: (group) => group.id },
    { id: "created", label: "Created", kind: "number", value: (group) => group.created.length },
    { id: "owned", label: "Currently owned", kind: "number", value: (group) => group.owned.length },
    { id: "both", label: "Both (overlap)", kind: "number", value: (group) => group.both },
    { id: "distinct", label: "Distinct matches", kind: "number", value: (group) => group.resources.length },
    { id: "identity", label: "Identity / contact", value: (group) => identityIssue(results.get(group.id)) || "Resolved user with reported mail" },
    { id: "audience", label: "Outreach audience", value: (group) => group.owned.length ? "Current owner" : "Not an outreach recipient (creator only)" },
  ];
  const active = groups.find((group) => group.id === selected);
  const detailColumns: ViewColumn<ResearchResource>[] = [
    { id: "name", label: "Resource", value: (resource) => resource.name },
    { id: "role", label: "Maker appears as", value: (resource) => makerRole(resource, selected ?? "") },
    { id: "type", label: "Type", value: (resource) => resource.typeLabel },
    { id: "environment", label: "Environment", value: (resource) => resource.environment },
    { id: "inspect", label: "Inspect", action: true, value: () => "", render: (resource) =>
      <Button onClick={() => setInspected(resource)} aria-label={`Inspect maker match ${resource.name}`}>Inspect resource</Button> },
  ];
  return <Card className={styles.root}>
    <Text as="h2" size={500} weight="semibold">Query-first maker review</Text>
    <Text>{resources.length} distinct matching resources. Created and Owned overlap; do not add maker totals to calculate resource totals.</Text>
    <Text>Preparation resolves only GUIDs referenced by this complete result. It does not enumerate the directory or query inventory again.</Text>
    {!prepared && <Button onClick={() => void resolve(groups.map((group) => group.id))}>Prepare maker review</Button>}
    {prepared && <>
      <Text role="status">{[...results.values()].filter((result) => result.status !== "pending").length} of {groups.length} identities checked{busy ? " - resolving" : retry.length ? " - review unfinished; pending or failed lookups remain" : ""}.</Text>
      <div className={styles.row}>
        {busy ? <Button onClick={() => { generation.current++; busyRef.current = false; setBusy(false); }}>Cancel identity resolution</Button> :
          <Button disabled={!retry.length} onClick={() => void resolve(retry)}>Retry failed or pending identities ({retry.length})</Button>}
        <Button disabled={!exceptions.length} onClick={() => {
          try { downloadCsv("maker-identity-contact-exceptions", exceptionCsv(exceptions)); onNotice(`Exported ${exceptions.length} resource/identity issues affecting ${new Set(exceptions.map((row) => JSON.stringify([row["Environment ID"], row.Type, row["Resource ID"]]))).size} distinct resources.`); }
          catch (error) { onError(`Exception export failed: ${error instanceof Error ? error.message : String(error)}`); }
        }}>Download identity exceptions ({exceptions.length})</Button>
      </div>
      <Text>Lookup misses do not establish deleted users, service principals or groups. Missing mail, disabled accounts and ambiguous contacts require review; no fallback recipient is chosen.</Text>
      <Field label="Search maker review"><Input value={search} onChange={(_event, data) => setSearch(data.value)} /></Field>
      <ResourceTable label="Query-first maker roles" columns={columns} rows={rows} getRowId={(group) => group.id} pageSize={25} exportDisabled />
      {active && <section aria-label="Maker appearance details">
        <Text weight="semibold">{name(active.id)}: {active.resources.length} distinct matches; only {active.owned.length} currently owned matches belong in owner outreach.</Text>
        <ResourceTable key={active.id} label="Maker appearance resources" columns={detailColumns} rows={active.resources} getRowId={(resource) => resource.key} pageSize={25} exportDisabled />
      </section>}
      <OutreachQueue groups={groups} results={results} busy={busy} columnViews={columnViews} environmentScope={environmentScope} runId={runId}
        defaultDraft={defaultDraft}
        activeId={selected} onActiveChange={setSelected} onNotice={onNotice} onError={onError} />
    </>}
    {visible && inspected && <ResourceInspector resource={inspected} onClose={() => setInspected(undefined)} onNotice={onNotice} onError={onError} />}
  </Card>;
}
