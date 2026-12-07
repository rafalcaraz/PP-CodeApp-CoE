import { useState } from "react";
import { Button, Card, Checkbox, Field, Input, Text, Textarea, makeStyles, tokens } from "@fluentui/react-components";
import { CopyRegular, ArrowDownloadRegular } from "@fluentui/react-icons";
import { downloadCsv } from "../../../utils/csv";
import { buildFollowup, copyFormattedEmail, DEFAULT_MESSAGE } from "./followup";
import type { Relationship, ResearchResource } from "./model";
import type { ResearchViews } from "./resourceColumns";

const useStyles = makeStyles({
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalS },
  preview: { padding: tokens.spacingHorizontalL, backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke2}`, overflowX: "auto" },
  table: { width: "100%", borderCollapse: "collapse", "& th, & td": { textAlign: "left", padding: tokens.spacingHorizontalS, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, overflowWrap: "anywhere" } },
  message: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
});
export function FollowupPanel({ resources, complete, selected, relationship, makerName, environmentScope, columnViews, enabled, runId, onNotice, onError, draft: controlledDraft, onDraftChange, ownerMail, title = "Follow-up draft" }: {
  resources: ResearchResource[]; complete: boolean; selected: Set<string>; relationship: Relationship;
  makerName?: string; environmentScope: string; enabled: boolean; runId: string; onNotice: (text: string) => void; onError: (text: string) => void;
  columnViews: ResearchViews;
  draft?: { message: string; signature: string };
  onDraftChange?: (draft: { message: string; signature: string }) => void;
  ownerMail?: string;
  title?: string;
}) {
  const styles = useStyles();
  const [localMessage, setMessage] = useState(DEFAULT_MESSAGE);
  const [localSignature, setSignature] = useState("");
  const message = controlledDraft?.message ?? localMessage, signature = controlledDraft?.signature ?? localSignature;
  const [onlySelected, setOnlySelected] = useState(false);
  const [partialFor, setPartialFor] = useState<string>();
  const allowPartial = !!runId && partialFor === runId;
  const subset = onlySelected ? resources.filter((r) => selected.has(r.key)) : resources;
  const available = enabled && (complete || allowPartial) && subset.length > 0;
  const draft = buildFollowup(subset, { name: makerName, environmentScope, columnViews, relationship, message, signature, partial: !complete, selected: onlySelected });
  const perform = async (action: () => Promise<void>, notice: string) => {
    try { await action(); onNotice(notice); }
    catch (error) { onError(`Email copy failed: ${error instanceof Error ? error.message : String(error)}`); }
  };
  return <Card className={styles.section}>
    <Text as="h2" size={500} weight="semibold">{title}</Text>
    <Text>Nothing is sent or attached automatically. Resource tables use the executed maker relationship, not usage telemetry.</Text>
    <Text>The email shows up to 15 rows per resource type, not interactive pages. Browse the remaining rows in Findings or include the full CSV manually.</Text>
    <Text>Chosen Findings columns, including custom properties, appear in this draft and its CSV. Review those values before copying or sharing; changing display filters does not select resources for the email.</Text>
    <Field label="Subject"><Input readOnly value="Review your Power Platform resources" /></Field>
    {ownerMail && <Field label="To (simulation only)"><Input readOnly value={ownerMail} /></Field>}
    <Field label="Admin message"><Textarea rows={4} resize="vertical" value={message} onChange={(_e, d) => onDraftChange ? onDraftChange({ message: d.value, signature }) : setMessage(d.value)} /></Field>
    <Field label="Closing / team signature"><Textarea value={signature} onChange={(_e, d) => onDraftChange ? onDraftChange({ message, signature: d.value }) : setSignature(d.value)} /></Field>
    {!ownerMail && <Checkbox label={`Use selected resources only (${selected.size})`} checked={onlySelected} onChange={(_e, d) => setOnlySelected(d.checked === true)} />}
    {!complete && <Checkbox label="Use loaded rows only (explicitly partial inventory)" checked={allowPartial} onChange={(_e, d) => setPartialFor(d.checked === true ? runId : undefined)} />}
    {!enabled && <Text>Run a current Basic resource query for one maker to prepare follow-up. Unsaved text stays in this tab; saving a template retains its reusable message/signature.</Text>}
    {enabled && !complete && !allowPartial && <Text>Load all results first, or explicitly choose a partial inventory above.</Text>}
    {available && <div className={styles.preview} aria-label="Email preview">
      <p>{draft.greeting}</p><p>{draft.introduction}</p><p>{draft.scope}</p>
      {draft.groups.map((group) => <section key={group.family} aria-label={`${group.family} email resources`}>
        <h3>{group.family}</h3><p>{group.caption}</p>
        <table className={styles.table}><thead><tr>{group.columns.map((column) => <th key={column.id}>{column.label}</th>)}</tr></thead>
          <tbody>{group.preview.map((r) => <tr key={r.key}>{group.columns.map((column) => <td key={column.id}>{column.value(r)}</td>)}</tr>)}</tbody></table>
      </section>)}
      <p className={styles.message}>{message}</p><p>Thanks,</p><p className={styles.message}>{signature}</p>
    </div>}
    <div className={styles.row}>
      <Button icon={<CopyRegular />} disabled={!available} onClick={() => void perform(() => copyFormattedEmail(draft.html, draft.plain), "Formatted email copied. Attach the CSV manually if needed.")}>Copy formatted email</Button>
      <Button icon={<CopyRegular />} disabled={!available} onClick={() => void perform(() => navigator.clipboard.writeText(draft.plain), "Plain-text email copied.")}>Copy plain text</Button>
      <Button icon={<ArrowDownloadRegular />} disabled={!available} onClick={() => {
        try {
          downloadCsv(`maker-resources-${complete ? "complete" : "partial"}${onlySelected ? "-selected" : ""}`, draft.csv);
          onNotice(`CSV downloaded: ${subset.length} resources (${complete ? "complete query result" : "partial inventory"}${onlySelected ? ", selected subset" : ""}). It is not attached to an email.`);
        } catch (error) { onError(`CSV download failed: ${error instanceof Error ? error.message : String(error)}`); }
      }}>Download resource CSV</Button>
    </div>
  </Card>;
}
