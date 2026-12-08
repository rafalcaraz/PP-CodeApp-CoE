import { useId } from "react";
import { Button, Dropdown, Field, Input, Option, Tab, TabList, Text, Textarea, makeStyles, tokens } from "@fluentui/react-components";
import { ALL_RESOURCE_TYPES, resourceTypeShort, type QuerySpec, type ResourceTypeValue } from "../../data/inventory";
import { getFieldSuggestions, type InventoryField } from "../../data/inventory.fields";
import { ConditionBuilder } from "./ConditionBuilder";
import type { BuilderMode } from "./workspace";

const useStyles = makeStyles({
  row: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: tokens.spacingHorizontalM },
  field: { minWidth: 0, flex: "1 1 220px" },
  control: { minWidth: 0, maxWidth: "100%" },
  notice: { padding: tokens.spacingHorizontalM, backgroundColor: tokens.colorNeutralBackground2 },
  textarea: { width: "100%", fontFamily: tokens.fontFamilyMonospace },
});

export function QueryEditorFields({ spec, mode, advancedText, fields, paired = false, availableTypes = ALL_RESOURCE_TYPES, pageSizeLabel = "Page size (1-500)",
  onSpecChange, onModeChange, onAdvancedChange, onReplaceAdvanced }: {
  spec: QuerySpec;
  mode: BuilderMode;
  advancedText: string;
  fields: InventoryField[];
  paired?: boolean;
  availableTypes?: ResourceTypeValue[];
  pageSizeLabel?: string;
  onSpecChange: (patch: Partial<QuerySpec>) => void;
  onModeChange: (mode: BuilderMode) => void;
  onAdvancedChange: (value: string) => void;
  onReplaceAdvanced: () => void;
}) {
  const styles = useStyles();
  const sortId = useId();
  return <>
    <TabList selectedValue={mode} onTabSelect={(_e, d) => onModeChange(d.value as BuilderMode)}>
      <Tab value="basic">Basic</Tab><Tab value="advanced" disabled={paired}>Advanced</Tab>
    </TabList>
    {mode === "basic" ? <>
      {paired && <Text className={styles.notice}>Connector-specific operation evidence requires a complete candidate scan, then exact local pairing. Raw clauses and Advanced conversion are unavailable for this draft. Reusable JSON preserves the builder spec; raw dashboard conversion is not supported.</Text>}
      {advancedText && <Text className={styles.notice}>Basic and Advanced are separate drafts. Returning to Basic does not translate Advanced edits.</Text>}
      <Field label="Resource types">
        <Dropdown className={styles.control} multiselect value={spec.resourceTypes.length ? spec.resourceTypes.map(resourceTypeShort).join(", ") : "All reportable resources"}
          selectedOptions={spec.resourceTypes} onOptionSelect={(_e, d) => onSpecChange({ resourceTypes: d.selectedOptions as ResourceTypeValue[] })}>
          {availableTypes.map((t) => <Option key={t} value={t} text={resourceTypeShort(t)}>{resourceTypeShort(t)}</Option>)}
        </Dropdown>
      </Field>
      <ConditionBuilder spec={spec} fields={fields} onChange={(conditions) => onSpecChange({ conditions, filters: [] })} />
      <div className={styles.row}>
        <Field label="Sort field (or type a path)" className={styles.field}>
          <Input list={sortId} value={spec.orderField} onChange={(_e, d) => onSpecChange({ orderField: d.value })} />
          <datalist id={sortId}>{getFieldSuggestions(spec.resourceTypes, "sort").map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}</datalist>
        </Field>
        <Field label="Sort direction"><Dropdown className={styles.control} value={spec.orderDirection === "asc" ? "Ascending" : "Descending"} selectedOptions={[spec.orderDirection]}
          onOptionSelect={(_e, d) => onSpecChange({ orderDirection: d.optionValue as "asc" | "desc" })}><Option value="asc">Ascending</Option><Option value="desc">Descending</Option></Dropdown></Field>
      </div>
    </> : <>
      <Text className={styles.notice}>Advanced is an independent clauses draft. Relative dates copied from Basic remain dynamic. Basic edits are not automatically merged.</Text>
      <Button onClick={onReplaceAdvanced}>Replace Advanced with current Basic clauses</Button>
      <Field label="Advanced clauses JSON">
        <Textarea rows={12} resize="vertical" className={styles.textarea} value={advancedText} onChange={(_e, d) => onAdvancedChange(d.value)} />
      </Field>
    </>}
    <Field label={pageSizeLabel} className={styles.field}>
      <Input type="number" min={1} max={500} value={String(spec.limit)} onChange={(_e, d) => onSpecChange({ limit: Number(d.value) })} />
    </Field>
  </>;
}
