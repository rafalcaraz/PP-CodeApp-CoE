import { useMemo, useState } from "react";
import {
  Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, Input, OverlayDrawer, Text, makeStyles, tokens,
} from "@fluentui/react-components";
import { CopyRegular, DismissRegular } from "@fluentui/react-icons";
import { readRowProperty } from "../../../shared/record-properties";
import { valueText } from "../../../shared/resource-table";
import { RawJsonAccordion } from "../../../components/RawJsonAccordion";
import type { ResearchResource } from "./model";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  property: { display: "flex", flexDirection: "column", alignItems: "start", gap: tokens.spacingVerticalXS, paddingBottom: tokens.spacingVerticalS, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  path: { fontFamily: tokens.fontFamilyMonospace, overflowWrap: "anywhere", whiteSpace: "normal", textAlign: "left", maxWidth: "100%" },
  value: { overflowWrap: "anywhere", whiteSpace: "pre-wrap", maxWidth: "100%" },
  drawer: { width: "min(520px, 90vw)", maxWidth: "90vw" },
});

function propertyPaths(value: unknown) {
  const entries: { path: string; value: unknown }[] = [];
  let truncated = false;
  const visit = (item: unknown, prefix: string, depth: number) => {
    if (!item || typeof item !== "object") return;
    for (const [key, child] of Object.entries(item)) {
      if (entries.length >= 200) { truncated = true; return; }
      if (key.includes(".")) continue;
      const path = `${prefix}.${key}`;
      entries.push({ path, value: child });
      if (depth < 8) visit(child, path, depth + 1);
      else if (child && typeof child === "object") truncated = true;
    }
  };
  visit(value, "properties", 0);
  return { entries, truncated };
}

export function ResourceProperties({ resource, fallback = false, choosePath, onNotice, onError }: {
  resource?: ResearchResource; fallback?: boolean; choosePath?: (path: string) => void;
  onNotice: (text: string) => void; onError: (text: string) => void;
}) {
  const styles = useStyles();
  const [search, setSearch] = useState("");
  const properties = resource ? readRowProperty(resource, "properties") : undefined;
  const { entries, truncated } = useMemo(() => propertyPaths(properties), [properties]);
  const filtered = entries.filter((entry) => `${entry.path} ${valueText(entry.value)}`.toLowerCase().includes(search.toLowerCase()));
  const copy = async (path: string) => {
    try { await navigator.clipboard.writeText(path); onNotice(`Property path copied: ${path}`); }
    catch (error) { onError(`Property path copy failed: ${error instanceof Error ? error.message : String(error)}`); }
  };
  return <div className={styles.root}>
    <Text weight="semibold">Property reference</Text>
    {!resource ? <Text>No matching displayed resource is available. Clear filters or load results to see a sample.</Text> : <>
      <Text>{fallback ? "Sample: first displayed resource" : "Inspected resource"} - {resource.name}</Text>
      <Text size={200}>{resource.typeLabel} - {resource.environment}</Text>
      {properties === undefined ? <Text role="status">Original properties were not returned. Run the investigation again to load them; unreturned fields cannot be inspected or used as custom values.</Text> : <>
        <Input aria-label="Search resource properties" placeholder="Search property paths and values" value={search} onChange={(_e, data) => setSearch(data.value)} />
        <Text size={200}>{choosePath ? "Choose a path to populate the custom-column editor." : "Copy a path to use it as a custom column."} Values are abbreviated here; the returned JSON below is complete.</Text>
        <Text size={200}>Paths use dots and numeric array indexes. Literal property names containing dots remain available in the JSON below.</Text>
        {filtered.map((entry) => {
          const value = valueText(entry.value);
          return <div key={entry.path} className={styles.property}>
            <Button appearance="subtle" size="small" className={styles.path} icon={choosePath ? undefined : <CopyRegular />}
              aria-label={`${choosePath ? "Use" : "Copy"} property path ${entry.path}`}
              onClick={() => choosePath ? choosePath(entry.path) : void copy(entry.path)}>{entry.path}</Button>
            <Text className={styles.value} size={200}>{value.length > 200 ? `${value.slice(0, 200)}...` : value || "Not reported"}</Text>
          </div>;
        })}
        {!filtered.length && <Text>No matching property paths.</Text>}
        {truncated && <Text>Property-path browsing is limited to 200 paths and nested depth 8. Use the complete returned JSON for other properties.</Text>}
        <RawJsonAccordion data={{ properties }} title="Returned inventory properties" />
      </>}
    </>}
  </div>;
}

export function ResourceInspector({ resource, onClose, onNotice, onError }: {
  resource: ResearchResource; onClose: () => void; onNotice: (text: string) => void; onError: (text: string) => void;
}) {
  const styles = useStyles();
  return <OverlayDrawer open modalType="non-modal" position="end" className={styles.drawer} aria-label="Resource inspector"
    onOpenChange={(_event, data) => { if (!data.open) onClose(); }}>
    <DrawerHeader><DrawerHeaderTitle action={<Button appearance="subtle" icon={<DismissRegular />} aria-label="Close resource inspector" onClick={onClose} />}>
      Inspect resource
    </DrawerHeaderTitle></DrawerHeader>
    <DrawerBody className={styles.root}>
      <Text weight="semibold">{resource.name}</Text>
      <Text>Read-only loaded inventory. You can continue using Findings while this panel is open.</Text>
      <dl><dt>Resource ID</dt><dd>{resource.id}</dd><dt>Environment ID</dt><dd>{resource.environmentId}</dd>
        <dt>Creator ID</dt><dd>{resource.createdBy || "Not reported"}</dd><dt>Current owner ID</dt><dd>{resource.ownerId || "Not reported"}</dd></dl>
      <ResourceProperties key={resource.key} resource={resource} onNotice={onNotice} onError={onError} />
    </DrawerBody>
  </OverlayDrawer>;
}
