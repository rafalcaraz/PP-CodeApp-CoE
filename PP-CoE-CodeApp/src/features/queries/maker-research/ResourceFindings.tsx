import { Button, Checkbox, Link, Tab, TabList, Text, makeStyles, tokens } from "@fluentui/react-components";
import { useState } from "react";
import { ResourceTable, type ViewColumn } from "../../../shared/resource-table";
import { UserChip } from "../../../components/UserChip";
import { getQueryResultHref } from "../routeResolver";
import type { Clause } from "../../../generated/models/PowerPlatformforAdminsV2Model";
import { familyQuery, RESOURCE_FAMILIES, resourceFamily, type ResearchResource, type ResourceFamily } from "./model";
import { familyDetailColumns, type ResearchViews } from "./resourceColumns";
import { clausesToKql } from "./kql";
import { ResourceInspector, ResourceProperties } from "./ResourceProperties";

const useStyles = makeStyles({
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalS },
  tabs: { flexWrap: "wrap" },
});
export function ResourceFindings({ resources, selected, disabled, complete, runId, clauses, batchSize, views, onViewsChange, onSelect, onNotice, onError, selectable = true, visible = true }: {
  resources: ResearchResource[]; selected: Set<string>; disabled: boolean; complete: boolean;
  runId: string; clauses: Clause[]; batchSize: number; onSelect: (keys: Set<string>) => void;
  onNotice: (text: string) => void; onError: (text: string) => void;
  views: ResearchViews; onViewsChange: (views: ResearchViews) => void;
  selectable?: boolean;
  visible?: boolean;
}) {
  const styles = useStyles();
  const [inspection, setInspection] = useState<{ key: string; runId: string; open: boolean }>();
  const [family, setFamily] = useState<ResourceFamily | "All">("All");
  const rows = family === "All" ? resources : resources.filter((r) => resourceFamily(r) === family);
  const inspected = inspection?.runId === runId ? rows.find((row) => row.key === inspection.key) : undefined;
  const copy = async (format: "KQL" | "clauses" | "Options") => {
    if (family === "All") return;
    try {
      const query = familyQuery(clauses, family);
      const value = format === "KQL" ? clausesToKql(query) : JSON.stringify(format === "clauses" ? query : { Top: batchSize, Skip: 0, SkipToken: "" }, null, 2);
      await navigator.clipboard.writeText(value);
      onNotice(`${family} ${format} copied for the executed maker/environment scope.`);
    } catch (error) { onError(`Resource query copy failed: ${error instanceof Error ? error.message : String(error)}`); }
  };
  const selectionColumn: ViewColumn<ResearchResource> = { id: "select", label: "Select", action: true, value: () => "", render: (r) => <Checkbox aria-label={`Select ${r.name}`} checked={selected.has(r.key)} disabled={disabled}
    onChange={(_e, d) => { const next = new Set(selected); if (d.checked) next.add(r.key); else next.delete(r.key); onSelect(next); }} /> };
  const columns: ViewColumn<ResearchResource>[] = [
    ...(selectable ? [selectionColumn] : []),
    { id: "name", label: "Resource", kind: "string", value: (r) => r.name, render: (r) => {
      const href = getQueryResultHref({ id: r.id, type: r.type, environmentId: r.environmentId });
      return href ? <Link href={`#${href}`}>{r.name}</Link> : <span>{r.name}</span>;
    } },
    { id: "type", label: "Type", kind: "category", value: (r) => r.typeLabel },
    { id: "environment", label: "Environment", kind: "category", value: (r) => r.environment },
    ...(family === "All" ? [] : familyDetailColumns(family).map((column) => ({ ...column, kind: "string" as const }))),
    { id: "creator", label: "Creator", kind: "string", value: (r) => r.createdBy, render: (r) => <UserChip id={r.createdBy} avatarSize={0} /> },
    { id: "owner", label: "Current owner", kind: "string", value: (r) => r.ownerId, render: (r) => <UserChip id={r.ownerId} avatarSize={0} /> },
    { id: "created", label: "Created", kind: "string", value: (r) => r.createdAt, defaultVisible: false },
    { id: "modified", label: "Modified", kind: "string", value: (r) => r.modifiedAt, defaultVisible: false },
    { id: "inspect", label: "Inspect", action: true, value: () => "", render: (r) => <Button size="small" aria-label={`Inspect resource ${r.name}`}
      onClick={() => setInspection({ key: r.key, runId, open: true })}>Inspect resource</Button> },
  ];
  return <>
    <TabList className={styles.tabs} aria-label="Resource sections" selectedValue={family} onTabSelect={(_event, data) => {
      const value = data.value === "All" ? "All" : RESOURCE_FAMILIES.find((name) => name === data.value);
      if (value) {
        setFamily(value); setInspection(undefined);
      }
    }}>
      <Tab value="All">All resources ({resources.length})</Tab>
      {RESOURCE_FAMILIES.map((value) => <Tab key={value} value={value}>{value} ({resources.filter((r) => resourceFamily(r) === value).length})</Tab>)}
    </TabList>
    <Text>Sections use the same loaded inventory. Counts are partial until all results load. Per-type query copies keep the executed scope and filters; running them elsewhere is a separate inventory read.</Text>
    <Text>Email and CSV use your chosen columns. All resources supplies the layout for types without their own customized view; display filters do not change the follow-up resource set.</Text>
    {family !== "All" && <div className={styles.row}>
      <Button disabled={disabled} onClick={() => void copy("KQL")}>Copy {family} KQL</Button>
      <Button disabled={disabled} onClick={() => void copy("clauses")}>Copy {family} clauses</Button>
      <Button disabled={disabled} onClick={() => void copy("Options")}>Copy {family} Options</Button>
    </div>}
    <ResourceTable key={family} label={family === "All" ? "Maker resources" : `${family} maker resources`} columns={columns} rows={rows} getRowId={(r) => r.key}
      pageSize={25} pageResetKey={runId}
      initialView={views[family] ?? views.All} onViewChange={(view) => onViewsChange({ ...views, [family]: view })}
      renderColumnReference={(first, choosePath) => <ResourceProperties key={(inspected ?? first)?.key ?? "empty"} resource={inspected ?? first}
        fallback={!inspected} choosePath={choosePath} onNotice={onNotice} onError={onError} />}
      exportDisabled scope={`${rows.length} distinct resource/environment records loaded. ${complete ? "All query results loaded." : "Incomplete inventory; filters apply to loaded rows only."}`} />
    {visible && inspected && inspection?.open && <ResourceInspector resource={inspected} onClose={() => setInspection({ ...inspection, open: false })}
      onNotice={onNotice} onError={onError} />}
  </>;
}
