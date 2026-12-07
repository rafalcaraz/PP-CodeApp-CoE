import { useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Text, makeStyles, tokens } from "@fluentui/react-components";
import { ResourceTable, type ViewColumn } from "../../../shared/resource-table";
import { DEFAULT_MESSAGE } from "./followup";
import { FollowupPanel } from "./FollowupPanel";
import { duplicateMailIds, ownerIssue, ownerRevision, type IdentityResults, type MakerAppearance, type OwnerDraft } from "./discovery";
import type { ResearchViews } from "./resourceColumns";
import type { ResearchFollowupDefaults } from "../../../data/savedQueries";

const initialDraft: OwnerDraft = { message: DEFAULT_MESSAGE, signature: "" };
const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: tokens.spacingHorizontalM },
});
export function OutreachQueue({ groups, results, busy, columnViews, environmentScope, runId, activeId, onActiveChange, onNotice, onError, defaultDraft = initialDraft }: {
  groups: MakerAppearance[]; results: IdentityResults; busy: boolean; columnViews: ResearchViews; environmentScope: string; runId: string;
  activeId?: string; onActiveChange: (id: string) => void; onNotice: (text: string) => void; onError: (text: string) => void;
  defaultDraft?: ResearchFollowupDefaults;
}) {
  const styles = useStyles();
  const [drafts, setDrafts] = useState(new Map<string, OwnerDraft>());
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [batch, setBatch] = useState<{ id: string; revision: string }[]>();
  const duplicates = duplicateMailIds(groups, results);
  const entries = groups.filter((group) => group.owned.length).map((group) => {
    const outcome = results.get(group.id);
    const draft: OwnerDraft = drafts.get(group.id) ?? defaultDraft;
    const user = outcome?.status === "found" ? outcome.user : undefined;
    const revision = user ? ownerRevision(group, user, draft, columnViews) : "";
    const issue = ownerIssue(group, results, duplicates);
    return { group, draft, user, revision, issue,
      status: issue ? "Needs attention" : draft.simulatedRevision === revision ? "Simulated sent" : "Ready / not simulated" };
  });
  // Retire changed receipts so reverting a column layout cannot revive an old simulation.
  const invalidated = entries.filter((entry) => entry.draft.simulatedRevision && entry.draft.simulatedRevision !== entry.revision);
  if (invalidated.length) setDrafts((previous) => {
    const next = new Map(previous);
    for (const entry of invalidated) next.set(entry.group.id, { message: entry.draft.message, signature: entry.draft.signature });
    return next;
  });
  const pending = groups.some((group) => !results.has(group.id) || results.get(group.id)?.status === "pending");
  const enabled = !busy && !pending;
  const ready = entries.filter((entry) => entry.status === "Ready / not simulated");
  const filtered = entries.filter((entry) => (filter === "All" || entry.status === filter) &&
    `${entry.group.id} ${entry.user?.displayName ?? ""} ${entry.user?.mail ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const active = filtered.find((entry) => entry.group.id === activeId) ?? filtered[0];
  const index = active ? filtered.indexOf(active) : -1;
  const simulate = (targets: { id: string; revision: string }[]) => {
    if (!enabled) { onError("Finish identity resolution before simulating owner outreach."); return; }
    const valid = targets.filter((target) => ready.some((entry) => entry.group.id === target.id && entry.revision === target.revision));
    if (!valid.length) { setBatch(undefined); onError("No current ready drafts remain in this simulation batch."); return; }
    const at = new Date().toISOString();
    setDrafts((previous) => {
      const next = new Map(previous);
      for (const target of valid) next.set(target.id, { ...(previous.get(target.id) ?? defaultDraft), simulatedRevision: target.revision, simulatedAt: at });
      return next;
    });
    setBatch(undefined);
    onNotice(`Simulated ${valid.length} owner follow-up${valid.length === 1 ? "" : "s"}; ${targets.length - valid.length} changed drafts skipped. No email was sent.`);
  };
  type Entry = typeof entries[number];
  const columns: ViewColumn<Entry>[] = [
    { id: "owner", label: "Owner", value: (entry) => entry.user?.displayName || entry.group.id,
      render: (entry) => <Button onClick={() => onActiveChange(entry.group.id)}>{entry.user?.displayName || entry.group.id}</Button> },
    { id: "mail", label: "Reported mail", value: (entry) => entry.user?.mail || "" },
    { id: "count", label: "Currently owned matches", kind: "number", value: (entry) => entry.group.owned.length },
    { id: "status", label: "Simulation status", value: (entry) => entry.status },
    { id: "issue", label: "Attention needed", value: (entry) => entry.issue || "" },
  ];
  return <section className={styles.root} aria-label="Owner follow-ups">
    <Text as="h3" size={500} weight="semibold">Owner follow-ups - simulation only</Text>
    <Text>Current owners only. Creator-only matches are excluded. No email is sent; drafts and simulated progress disappear when you leave or reload.</Text>
    <Text>{ready.length} ready; {entries.filter((entry) => entry.status === "Simulated sent").length} simulated sent; {entries.filter((entry) => entry.issue).length} need attention.</Text>
    {!enabled && <Text>Finish or retry the pending identity lookups before simulating. Lookup failures remain visible and are skipped.</Text>}
    <div className={styles.row}>
      <Field label="Search owner follow-ups"><Input value={search} onChange={(_event, data) => setSearch(data.value)} /></Field>
      <Field label="Follow-up status"><Dropdown value={filter} selectedOptions={[filter]} onOptionSelect={(_event, data) => { if (data.optionValue) setFilter(data.optionValue); }}>
        {["All", "Ready / not simulated", "Simulated sent", "Needs attention"].map((value) => <Option key={value}>{value}</Option>)}
      </Dropdown></Field>
      <Button disabled={!enabled || !ready.length} onClick={() => setBatch(ready.map((entry) => ({ id: entry.group.id, revision: entry.revision })))}>
        Simulate send all ready ({ready.length})
      </Button>
    </div>
    <ResourceTable label="Owner follow-up queue" columns={columns} rows={filtered} getRowId={(entry) => entry.group.id} pageSize={25} exportDisabled />
    {active && <>
      <div className={styles.row}>
        <Button disabled={index <= 0} onClick={() => onActiveChange(filtered[index - 1].group.id)}>Previous owner</Button>
        <Text>Owner {index + 1} of {filtered.length}: {active.user?.displayName || active.group.id}</Text>
        <Button disabled={index >= filtered.length - 1} onClick={() => onActiveChange(filtered[index + 1].group.id)}>Next owner</Button>
      </div>
      {active.issue ? <Text>{active.issue}. Review/export the identity exceptions; no recipient fallback is used.</Text> : <>
        <FollowupPanel key={active.group.id} resources={active.group.owned} complete selected={new Set()} relationship="ownerId"
          makerName={active.user?.displayName} ownerMail={active.user?.mail?.trim()} environmentScope={environmentScope}
          columnViews={columnViews} enabled runId={runId} draft={active.draft}
          onDraftChange={(draft) => setDrafts((previous) => new Map(previous).set(active.group.id, draft))}
          onNotice={onNotice} onError={onError} />
        <Text>{active.status}{active.status === "Simulated sent" && active.draft.simulatedAt ? ` at ${active.draft.simulatedAt}` : ""}. This is not a delivery receipt.</Text>
        <Button disabled={!enabled || active.status !== "Ready / not simulated"} onClick={() => simulate([{ id: active.group.id, revision: active.revision }])}>Simulate send</Button>
      </>}
    </>}
    <Dialog open={!!batch} onOpenChange={(_event, data) => { if (!data.open) setBatch(undefined); }}>
      <DialogSurface><DialogBody><DialogTitle>Simulate owner follow-ups?</DialogTitle>
        <DialogContent>{batch?.length ?? 0} ready owner drafts selected; {entries.length - (batch?.length ?? 0)} other owner entries excluded. This only records temporary simulated progress. Nothing will be sent.</DialogContent>
        <DialogActions><Button onClick={() => setBatch(undefined)}>Cancel simulation</Button>
          <Button disabled={!enabled} onClick={() => simulate(batch ?? [])}>Confirm simulation</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
