import { useState } from "react";
import { Button, Combobox, Field, Input, Option, Text, makeStyles, tokens } from "@fluentui/react-components";
import { DismissRegular } from "@fluentui/react-icons";
import { ENVIRONMENT_ID, normalizeEnvironmentIds, normalizeGuid } from "./model";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: tokens.spacingHorizontalS },
  field: { minWidth: 0, flex: "1 1 240px" },
  selected: { whiteSpace: "normal", overflowWrap: "anywhere", textAlign: "left", maxWidth: "100%" },
});

export function EnvironmentScopePicker({ environments, selected, onChange }: {
  environments: Map<string, string>; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const styles = useStyles();
  const [search, setSearch] = useState("");
  const [manualId, setManualId] = useState("");
  const options = new Map([...environments].map(([id, name]) => [normalizeGuid(id), name]));
  const matches = [...options].filter(([id, name]) => `${name} ${id}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
  const validId = ENVIRONMENT_ID.test(normalizeGuid(manualId));
  return <div className={styles.root}>
    <Field label="Search and select environments">
      <Combobox multiselect placeholder="Search by environment name or ID" value={search} selectedOptions={selected}
        onChange={(event) => setSearch(event.target.value)} onOptionSelect={(_event, data) => {
          if (!data.optionValue) return;
          const id = data.optionValue;
          onChange(normalizeEnvironmentIds(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]));
        }}>
        {matches.map(([id, name]) => <Option key={id} value={id} text={`${name} - ${id}`}>{name} - {id}</Option>)}
        {!matches.length && <Option disabled value="__empty__">No matching environments. Add an ID below if needed.</Option>}
      </Combobox>
    </Field>
    <div className={styles.row} aria-label="Selected environments">
      {selected.map((id) => <Button key={id} size="small" className={styles.selected} icon={<DismissRegular />}
        aria-label={`Remove environment ${options.get(id) || id} (${id})`}
        onClick={() => onChange(selected.filter((item) => item !== id))}>{options.get(id) || id} ({id})</Button>)}
      {!!selected.length && <Button size="small" onClick={() => onChange([])}>Clear selected environments</Button>}
    </div>
    <div className={styles.row}>
      <Field label="Environment ID (GUID or Default-GUID)" className={styles.field}
        validationState={manualId && !validId ? "error" : "none"}
        validationMessage={manualId && !validId ? "Enter a GUID or Default-GUID environment ID." : undefined}>
        <Input value={manualId} onChange={(_event, data) => setManualId(data.value)} />
      </Field>
      <Button disabled={!validId} onClick={() => {
        onChange(normalizeEnvironmentIds([...selected, manualId])); setManualId("");
      }}>Add environment</Button>
    </div>
    <Text>{selected.length} selected. An empty selection does not mean All environments.</Text>
  </div>;
}
