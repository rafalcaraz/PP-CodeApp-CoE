import { Disclosure } from "../../../shared/ui/Disclosure";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Badge, Button, Card, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Spinner, Text, Textarea, makeStyles, tokens } from "@fluentui/react-components";
import { CopyRegular, PersonSearchRegular, PlayRegular, SaveRegular } from "@fluentui/react-icons";
import { buildQueryExecutionPlan, getEnvironmentNameMap, ResourceType } from "../../../data/inventory";
import { getFieldSuggestions } from "../../../data/inventory.fields";
import { validateClausesValue } from "../../../data/clauseValidation";
import { lookupUser, searchUsersByEmail, type UserRef } from "../../../data/userEnrichment";
import { createMakerResearchQuery, deleteMakerResearchQuery, listMakerResearchQueries, updateMakerResearchQuery, type MakerResearchDefinition, type MakerResearchInput, type ResearchFollowupDefaults } from "../../../data/savedQueries";
import type { Clause } from "../../../generated/models/PowerPlatformforAdminsV2Model";
import { ErrorPane } from "../../../components/Status";
import { UserChip } from "../../../components/UserChip";
import { ResourceTable, type ViewColumn } from "../../../shared/resource-table";
import { createExecution, drainExecution, nextPage, type Execution } from "../execution";
import { QueryEditorFields } from "../QueryEditorFields";
import { QueryResults } from "../QueryResults";
import { resultColumns, type BuilderMode } from "../workspace";
import { canonicalResources, compileResearch, defaultResearchSpec, GUID, makerSummaries, normalizeGuid, RESEARCH_TYPES, researchResources, scopedField, type MakerSummary, type ResearchScope } from "./model";
import { clausesToKql } from "./kql";
import { ResourceFindings } from "./ResourceFindings";
import { FollowupPanel } from "./FollowupPanel";
import { EnvironmentScopePicker } from "./EnvironmentScopePicker";
import type { ResearchViews } from "./resourceColumns";
import { MakerReview } from "./MakerReview";
import { DEFAULT_MESSAGE } from "./followup";
import { MakerOwnerFollowup } from "./MakerOwnerFollowup";
import { AttestationLauncher } from "./AttestationLauncher";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0 },
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM, minWidth: 0 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: tokens.spacingHorizontalM },
  field: { minWidth: 0, flex: "1 1 240px" },
  muted: { color: tokens.colorNeutralForeground2 },
  code: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", overflow: "auto", maxHeight: "360px", fontFamily: tokens.fontFamilyMonospace },
});
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
interface ResearchRun { id: number; execution: Execution; scope: ResearchScope; canonical: boolean; summary: boolean; authoredDefinitionJson: string }
const initialScope: ResearchScope = { makerId: "", environmentIds: [], allEnvironments: false, relationship: "createdBy", agentsOnly: false, exercise: "resources" };

async function nextResearchPage(execution: Execution, canonical: boolean) {
  const previousCount = canonical ? researchResources(execution.rows, new Map()).length : 0;
  const result = await nextPage(execution);
  if (!result.ok || !canonical) return result;
  const count = researchResources(result.execution.rows, new Map()).length;
  if (result.execution.token && count === previousCount) {
    return { ...result, execution: { ...result.execution, token: undefined, complete: false,
      warning: "The connector returned no new resource identities. Paging stopped; inventory remains incomplete." } };
  }
  return result;
}

export function MakerResearchView() {
  const styles = useStyles();
  const loadId = new URLSearchParams(useLocation().search).get("load");
  const [scope, setScope] = useState(initialScope);
  const [makerInput, setMakerInput] = useState("");
  const [maker, setMaker] = useState<UserRef>();
  const [candidates, setCandidates] = useState<UserRef[]>([]);
  const [resolving, setResolving] = useState(false);
  const [environments, setEnvironments] = useState(new Map<string, string>());
  const [spec, setSpec] = useState(defaultResearchSpec);
  const [mode, setMode] = useState<BuilderMode>("basic");
  const [advancedText, setAdvancedText] = useState("");
  const [library, setLibrary] = useState<MakerResearchDefinition[]>([]);
  const [search, setSearch] = useState("");
  const [loaded, setLoaded] = useState<MakerResearchDefinition>();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [run, setRun] = useState<ResearchRun>();
  const [selected, setSelected] = useState(new Set<string>());
  const [findingViews, setFindingViews] = useState<ResearchViews>({});
  const [layoutRevision, setLayoutRevision] = useState(0);
  const [followupDefaults, setFollowupDefaults] = useState<ResearchFollowupDefaults>({ message: DEFAULT_MESSAGE, signature: "" });
  const [saveOpen, setSaveOpen] = useState(false);
  const savePanel = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const generation = useRef(0), identityGeneration = useRef(0), busyRef = useRef(false), savingRef = useRef(false);
  const key = JSON.stringify({ scope, spec, mode, advancedText: mode === "advanced" ? advancedText : "", revision });
  const stale = !!run && run.execution.key !== key;
  const invalidate = useCallback(() => { generation.current++; busyRef.current = false; setBusy(false); setSelected(new Set()); setRevision((n) => n + 1); setNotice(""); }, []);
  const changeScope = (patch: Partial<ResearchScope>) => { invalidate(); setScope((s) => ({ ...s, ...patch })); };
  const applyDefinition = useCallback((q: MakerResearchDefinition) => {
    invalidate(); setLoaded(q); setName(q.name); setDescription(q.description);
    setSpec(q.spec ?? { ...defaultResearchSpec(), limit: q.pageSize });
    setMode(q.source === "builder" ? "basic" : "advanced");
    setAdvancedText(q.source === "raw" ? JSON.stringify(q.clauses, null, 2) : "");
    setFindingViews(Object.fromEntries(Object.entries(q.presentation ?? {}).map(([family, view]) => [family, { ...view, filters: {} }])));
    setLayoutRevision((value) => value + 1);
    setFollowupDefaults(q.followup ? { ...q.followup } : { message: DEFAULT_MESSAGE, signature: "" });
    setScope((s) => ({ ...s, investigationMode: q.exercise === "summary" ? "maker" : s.investigationMode, exercise: q.exercise, relationship: q.relationship, agentsOnly: q.agentsOnly }));
  }, [invalidate]);
  const cancelPending = useCallback(() => { generation.current++; identityGeneration.current++; }, []);
  useEffect(() => {
    let active = true;
    getEnvironmentNameMap().then((map) => { if (active) setEnvironments(new Map([...map].map(([id, name]) => [normalizeGuid(id), name]))); })
      .catch((cause) => { if (active) setError(`Environment names could not load; enter an environment ID instead. ${message(cause)}`); });
    listMakerResearchQueries().then((items) => {
      if (!active) return;
      setLibrary(items);
      if (loadId) {
        const q = items.find((item) => item.id === loadId);
        if (q) applyDefinition(q);
        else setError("The requested Maker Research template was not found.");
      }
    }).catch((cause) => { if (active) setError(`Research library unavailable: ${message(cause)}`); });
    return () => { active = false; cancelPending(); };
  }, [loadId, applyDefinition, cancelPending]);
  const raw = useMemo(() => {
    try {
      const value: unknown = JSON.parse(advancedText || "[]");
      const checked = validateClausesValue(value);
      if (!checked.ok) throw new Error(checked.message);
      return { clauses: checked.clauses as Clause[], error: "" };
    } catch (cause) { return { clauses: [] as Clause[], error: message(cause) }; }
  }, [advancedText]);
  const compiled = useMemo(() => {
    try {
      if (mode === "advanced" && raw.error) throw new Error(raw.error);
      const clauses = compileResearch(scope, spec, mode === "advanced" ? raw.clauses : undefined);
      return { clauses: mode === "basic" && scope.exercise === "resources" ? canonicalResources(clauses) : clauses, error: "" };
    } catch (cause) { return { clauses: [] as Clause[], error: message(cause) }; }
  }, [scope, spec, mode, raw]);
  const shownClauses = run && !stale ? run.execution.clauses : compiled.clauses;
  const kql = useMemo(() => {
    try { return { text: clausesToKql(shownClauses), error: "" }; }
    catch (cause) { return { text: "", error: message(cause) }; }
  }, [shownClauses]);
  const options = { Top: spec.limit, Skip: 0, SkipToken: "" };
  const findings = useMemo(() => {
    try {
      return {
        resources: run?.canonical ? researchResources(run.execution.rows, environments) : [],
        summaries: run?.summary && run.execution.complete ? makerSummaries(run.execution.rows) : [],
        error: "",
      };
    } catch (cause) { return { resources: [], summaries: [], error: message(cause) }; }
  }, [run, environments]);
  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice(`${label} copied.`); }
    catch (cause) { setError(`${label} copy failed: ${message(cause)}`); }
  };
  const resolveMaker = async () => {
    const id = ++identityGeneration.current;
    setResolving(true); setError(""); setCandidates([]);
    try {
      const guid = normalizeGuid(makerInput);
      if (GUID.test(guid)) {
        changeScope({ makerId: guid, missingMaker: false });
        const result = await lookupUser(guid);
        if (id !== identityGeneration.current) return;
        if (!result.ok) throw new Error(result.error);
        setMaker(result.data ?? undefined);
        if (!result.data) setNotice("Could not locate a current user with this GUID. You can still investigate; it may identify a deleted account or a service identity.");
      } else {
        const result = await searchUsersByEmail(makerInput);
        if (id !== identityGeneration.current) return;
        if (!result.ok) throw new Error(result.error);
        if (result.data.length === 1) {
          setMaker(result.data[0]); changeScope({ makerId: result.data[0].id, missingMaker: false });
        } else {
          setCandidates(result.data);
          setNotice(result.data.length ? "Select the exact identity to investigate." : "No exact email/UPN match was returned. You can investigate using an object GUID instead.");
        }
      }
    } catch (cause) { if (id === identityGeneration.current) setError(`Identity lookup failed: ${message(cause)}`); }
    finally { if (id === identityGeneration.current) setResolving(false); }
  };
  const execute = async () => {
    if (busyRef.current || compiled.error) return;
    const id = ++generation.current;
    busyRef.current = true; setBusy(true); setError(""); setNotice(""); setSelected(new Set());
    try {
      const clauses = compileResearch(scope, spec, mode === "advanced" ? raw.clauses : undefined, new Date());
      const canonical = mode === "basic" && scope.exercise === "resources";
      const snapshot = createExecution(key, canonical ? canonicalResources(clauses) : clauses, spec.limit);
      const result = await nextResearchPage(snapshot, canonical);
      if (id !== generation.current) return;
      if (!result.ok) throw new Error(result.error);
      setRun({ id, execution: result.execution, scope: structuredClone(scope), canonical, summary: scope.exercise === "summary" && mode === "basic",
        authoredDefinitionJson: JSON.stringify({ schemaVersion: 1, source: mode === "basic" ? "builder" : "raw", spec, scope, ...(mode === "advanced" ? { clauses: raw.clauses } : {}) }) });
      if (result.execution.warning) setError(result.execution.warning);
    } catch (cause) { if (id === generation.current) setError(`Query failed: ${message(cause)} Previous results, if any, are retained.`); }
    finally { if (id === generation.current) { busyRef.current = false; setBusy(false); } }
  };
  const continueRun = async (all: boolean) => {
    if (!run?.execution.token || stale || busyRef.current) return;
    const id = ++generation.current;
    busyRef.current = true; setBusy(true); setError("");
    try {
      if (all) {
        const result = await drainExecution(run.execution, (execution) => {
          if (id === generation.current) setRun({ ...run, execution });
        }, () => id !== generation.current, undefined, (execution) => nextResearchPage(execution, run.canonical));
        if (id !== generation.current || result.cancelled) return;
        setRun({ ...run, execution: result.execution });
        if (result.error || !result.execution.complete) setError(`Inventory remains incomplete: ${result.error ?? "Completion could not be established."}`);
      } else {
        const result = await nextResearchPage(run.execution, run.canonical);
        if (id !== generation.current) return;
        if (!result.ok) throw new Error(result.error);
        setRun({ ...run, execution: result.execution });
        if (result.execution.warning) setError(result.execution.warning);
      }
    } catch (cause) { if (id === generation.current) setError(`Loading stopped; retained results may be incomplete. ${message(cause)}`); }
    finally { if (id === generation.current) { busyRef.current = false; setBusy(false); } }
  };
  const save = async (update: boolean) => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError("");
    try {
      if (mode === "advanced" && raw.error) throw new Error(raw.error);
      const input: MakerResearchInput = {
        name, description, source: mode === "basic" ? "builder" : "raw", spec: mode === "basic" ? spec : undefined,
        clauses: mode === "basic" ? buildQueryExecutionPlan(spec, new Date()).clauses : raw.clauses,
        pageSize: spec.limit, relationship: scope.relationship, agentsOnly: scope.agentsOnly, exercise: scope.exercise,
        presentation: findingViews, followup: followupDefaults,
      };
      const saved = update && loaded ? await updateMakerResearchQuery(loaded.id, input, loaded.revisionId ?? "") : await createMakerResearchQuery(input);
      if (!saved) throw new Error("The template no longer exists. Save as a new template.");
      setLoaded(saved); setLibrary((items) => [saved, ...items.filter((item) => item.id !== saved.id)]); setNotice("Reusable template saved: query, column layouts and reusable message/signature. Maker, environments, results, table filters and simulated progress were not saved.");
    } catch (cause) { setError(`Template was not saved: ${message(cause)} Your draft is retained.`); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const starter = (exercise: ResearchScope["exercise"], allEnvironments?: boolean) => {
    invalidate(); setSpec(defaultResearchSpec()); setMode("basic"); setAdvancedText(""); setLoaded(undefined); setName(""); setDescription("");
    setScope((s) => ({ ...s, exercise, allEnvironments: allEnvironments ?? s.allEnvironments, missingMaker: false }));
  };
  const fields = getFieldSuggestions(spec.resourceTypes, "filter").filter((f) => !scopedField.test(f.path));
  const queryFirst = scope.investigationMode === "query";
  const describeScope = (value: ResearchScope) => `${value.investigationMode === "query" ? "Query-first: creator and current owner appearances; owner-only outreach" : `${value.exercise === "summary" ? "All makers" : value.missingMaker ? "Identity unavailable" : value.makerId || "Choose a maker"}; ${value.relationship === "createdBy" ? "Created by" : "Currently owned by"}`}; ${value.allEnvironments ? "All environments (explicit)" : value.environmentIds.length ? value.environmentIds.map((id) => `${environments.get(id) || "Environment"} (${id})`).join(", ") : "Choose environments"}; ${value.agentsOnly ? "Copilot Studio agents only" : "Apps, flows, agents and sites"}`;
  const followupEnabled = !!run?.canonical && run.scope.investigationMode !== "query" && !stale && !busy && !findings.error && !run.scope.missingMaker && GUID.test(run.scope.makerId);
  const reviewEnabled = queryFirst && run?.scope.investigationMode === "query" && run.canonical && run.execution.complete && !stale && !busy && !findings.error;
  const environmentScope = run?.scope.allEnvironments ? "all environments" : run?.scope.environmentIds.map((id) => `${environments.get(id) || "Environment"} (${id})`).join(", ") || "no executed scope";
  const runId = run ? `${run.id}:${run.execution.startedAt}:${run.execution.key}` : "";
  const summaryColumns: ViewColumn<MakerSummary>[] = [
    { id: "makerId", label: "Maker", value: (summary) => summary.makerId, render: (summary) =>
      <Button disabled={stale || busy || (!!summary.makerId && !GUID.test(summary.makerId))} onClick={() => {
        setMakerInput(summary.makerId); setMaker(undefined); setCandidates([]); identityGeneration.current++; setResolving(false);
        changeScope({ exercise: "resources", makerId: summary.makerId, missingMaker: !summary.makerId });
      }}>{summary.makerId ? <UserChip id={summary.makerId} showFullId clickable={false} avatarSize={0} /> :
        (run?.scope.relationship === "createdBy" ? "Creator unavailable" : "Owner unavailable")}</Button> },
    ...(["Apps", "Flows", "Agents", "Power Pages", "Total"] as const).map((family) => ({
      id: family, label: family, kind: "number" as const, value: (summary: MakerSummary) => summary[family],
    })),
  ];
  return <div className={styles.root}>
    <header className={styles.section}><Text as="h1" size={600} weight="semibold">Maker Research</Text>
      <Text>Investigate Power Platform resources, learn the queries, and prepare a manual follow-up. Read-only inventory: no resources are changed and no email is sent.</Text></header>
    {(error || findings.error) && <div role="alert"><ErrorPane title="Maker Research needs attention" message={error || findings.error} /><Button onClick={() => setError("")}>Dismiss</Button></div>}
    {notice && <Text role="status">{notice}</Text>}
    <Card className={styles.section}>
      <Text as="h2" size={500} weight="semibold">Investigation scope</Text>
      <Field label="Investigation approach"><Dropdown value={queryFirst ? "Query-first discovery" : "Maker lookup"} selectedOptions={[queryFirst ? "query" : "maker"]}
        onOptionSelect={(_event, data) => {
          identityGeneration.current++; setResolving(false); setCandidates([]);
          changeScope({ investigationMode: data.optionValue === "query" ? "query" : "maker", exercise: "resources", missingMaker: false });
        }}>
        <Option value="maker">Maker lookup</Option><Option value="query">Query-first discovery</Option>
      </Dropdown></Field>
      {queryFirst ? <Text>Find matching resources first, then review creator and current owner appearances. Outreach targets current owners only and is simulated, never sent.</Text> : <><div className={styles.row}>
        <Field label="Maker GUID or exact email / UPN" className={styles.field}>
          <Input value={makerInput} onChange={(_e, d) => {
            identityGeneration.current++; setResolving(false); setMakerInput(d.value); setMaker(undefined); setCandidates([]);
            changeScope({ makerId: GUID.test(normalizeGuid(d.value)) ? normalizeGuid(d.value) : "", missingMaker: false });
          }} />
        </Field>
        <Button icon={<PersonSearchRegular />} disabled={resolving || !makerInput.trim()} onClick={() => void resolveMaker()}>Resolve maker</Button>
      </div>
      {resolving && <Spinner size="tiny" label="Resolving identity" />}
      {maker && <Text>{maker.displayName} - {maker.mail || maker.upn || "Email unavailable"} - {maker.id}{maker.enabled === false ? " (account disabled)" : ""}</Text>}
      {candidates.map((candidate) => <Button key={candidate.id} onClick={() => { setMaker(candidate); setCandidates([]); changeScope({ makerId: candidate.id, missingMaker: false }); }}>{candidate.displayName} - {candidate.mail || candidate.upn} - {candidate.id}</Button>)}
      <div className={styles.row}>
        <Field label="Maker relationship"><Dropdown value={scope.relationship === "createdBy" ? "Created by" : "Currently owned by"} selectedOptions={[scope.relationship]}
          onOptionSelect={(_e, d) => changeScope({ relationship: d.optionValue === "ownerId" ? "ownerId" : "createdBy" })}>
          <Option value="createdBy">Created by</Option><Option value="ownerId">Currently owned by</Option>
        </Dropdown></Field>
      </div></>}
      <Checkbox label="All environments (explicit opt-in)" checked={scope.allEnvironments} onChange={(_e, d) => changeScope({ allEnvironments: d.checked === true })} />
      {!scope.allEnvironments && <EnvironmentScopePicker environments={environments} selected={scope.environmentIds} onChange={(environmentIds) => changeScope({ environmentIds })} />}
      <Checkbox label="Copilot Studio agents only" checked={scope.agentsOnly} onChange={(_e, d) => {
        changeScope({ agentsOnly: d.checked === true }); setSpec((s) => ({ ...s, resourceTypes: d.checked ? [ResourceType.CopilotStudioAgent] : [...RESEARCH_TYPES] }));
      }} />
      <Text className={styles.muted}>Power Pages is preview and requires eligible admin access. Returned records are not proof of active usage; zero returned sites does not establish tenant-wide absence.</Text>
      <Text className={styles.muted}>First-party Dynamics agents with a schema name starting msdyn_ are excluded.</Text>
      <Text weight="semibold">{describeScope(scope)}</Text>
    </Card>
    <Card className={styles.section}>
      <Text as="h2" size={500} weight="semibold">Exercises and saved templates</Text>
      <div className={styles.row}>
        {queryFirst ? <Button disabled={saving} onClick={() => {
          starter("resources");
          setScope((value) => ({ ...value, agentsOnly: true }));
          setSpec({ ...defaultResearchSpec(), resourceTypes: [ResourceType.CopilotStudioAgent], filters: [{ field: "properties.harness", op: "in~", value: "Standard" }] });
        }}>Standard-harness agents</Button> : <><Button disabled={saving} onClick={() => starter("resources", true)}>Maker across environments</Button>
        <Button disabled={saving} onClick={() => starter("summary")}>Makers in scope</Button>
        <Button disabled={saving} onClick={() => starter("resources", false)}>Maker in selected environments</Button></>}
      </div>
      <Field label="Search research templates"><Input value={search} onChange={(_e, d) => setSearch(d.value)} /></Field>
      {library.filter((q) => (!queryFirst || q.exercise === "resources") && `${q.name} ${q.description}`.toLowerCase().includes(search.toLowerCase())).map((q) =>
        <div key={q.id}><Button disabled={saving} onClick={() => applyDefinition(q)}>{q.name}</Button> <Text>{q.description}</Text></div>)}
      {!library.length && <Text>No personal research templates yet. Built-in exercises are available without saving.</Text>}
    </Card>
    <Card className={styles.section}>
      <div className={styles.row}><Text as="h2" size={500} weight="semibold">Query workspace</Text>{loaded && <Badge>{loaded.name}</Badge>}</div>
      <Text>Maker/environment predicates are supplied by the scope controls. Templates retain the reusable query, Findings layouts and reusable message/signature, not investigation bindings or results.</Text>
      <Disclosure open summary={"Customize query (Basic / Advanced)"}><div className={styles.section}>
        <QueryEditorFields spec={spec} mode={mode} advancedText={advancedText} fields={fields} availableTypes={RESEARCH_TYPES} pageSizeLabel="API batch size (1-500)"
          onSpecChange={(patch) => { invalidate(); setSpec((s) => ({ ...s, ...patch })); }}
          onModeChange={(next) => {
            invalidate(); setMode(next);
            if (next === "advanced" && !advancedText) {
              try { setAdvancedText(JSON.stringify(buildQueryExecutionPlan(spec, new Date()).clauses, null, 2)); }
              catch (cause) { setError(`Advanced seed failed: ${message(cause)}`); }
            }
          }} onAdvancedChange={(value) => { invalidate(); setAdvancedText(value); }}
          onReplaceAdvanced={() => {
            try { invalidate(); setAdvancedText(JSON.stringify(buildQueryExecutionPlan(spec, new Date()).clauses, null, 2)); }
            catch (cause) { setError(`Advanced seed failed: ${message(cause)}`); }
          }} />
      </div></Disclosure>
      {compiled.error && <Text>{compiled.error}</Text>}
      {mode === "advanced" && scope.exercise === "summary" && <Text>Advanced output is custom: environment scope still applies, but return to Basic for the standard maker breakdown.</Text>}
      <div className={styles.row}>
        <Button appearance="primary" icon={<PlayRegular />} disabled={busy || !!compiled.error} onClick={() => void execute()}>Run investigation</Button>
        <Button icon={<CopyRegular />} disabled={!!compiled.error || !!kql.error} onClick={() => void copy("KQL", kql.text)}>Copy KQL</Button>
        <Button icon={<CopyRegular />} disabled={!!compiled.error} onClick={() => void copy("Clauses array", JSON.stringify(shownClauses, null, 2))}>Copy clauses</Button>
        <Button icon={<CopyRegular />} disabled={!Number.isInteger(spec.limit) || spec.limit < 1 || spec.limit > 500} onClick={() => void copy("Initial pagination options", JSON.stringify(options, null, 2))}>Copy Options</Button>
      </div>
      <Disclosure summary={<>{run && !stale ? "Executed query" : "Populated query preview"}: KQL, clauses, and separate Options</>}>
        {kql.error ? <Text>KQL unavailable: {kql.error}</Text> : <pre className={styles.code}>{kql.text}</pre>}
        <Text weight="semibold">Clauses array</Text><pre className={styles.code}>{JSON.stringify(shownClauses, null, 2)}</pre>
        <Text weight="semibold">Options (separate input; starts a new query)</Text><pre className={styles.code}>{JSON.stringify(options, null, 2)}</pre>
      </Disclosure>
      <Disclosure ref={savePanel} tabIndex={-1} open={saveOpen} onToggle={(event) => setSaveOpen(event.currentTarget.open)} summary={"Save reusable template"}><div className={styles.section}>
        <Text>Save the query, visible columns/custom paths, widths/sort and reusable message/signature. Temporary table filters, identities, environments, results and simulated status are excluded. Review text for maker-specific wording before saving; saved text is not automatically anonymized.</Text>
        {queryFirst && <>
          <Field label="Reusable admin message"><Textarea value={followupDefaults.message} onChange={(_event, data) => setFollowupDefaults((draft) => ({ ...draft, message: data.value }))} /></Field>
          <Field label="Reusable closing / team signature"><Textarea value={followupDefaults.signature} onChange={(_event, data) => setFollowupDefaults((draft) => ({ ...draft, signature: data.value }))} /></Field>
          <Text>These defaults initialize owner drafts. Individual owner edits are temporary and are not saved into the template.</Text>
        </>}
        <Field label="Template name"><Input value={name} onChange={(_e, d) => setName(d.value)} /></Field>
        <Field label="Template description"><Textarea value={description} onChange={(_e, d) => setDescription(d.value)} /></Field>
        <div className={styles.row}><Button icon={<SaveRegular />} disabled={saving || !name.trim()} onClick={() => void save(false)}>Save as new template</Button>
          {loaded && <><Button disabled={saving || !name.trim()} onClick={() => void save(true)}>Update template</Button><Button disabled={saving} onClick={() => setDeleteOpen(true)}>Delete template</Button></>}
        </div>
      </div></Disclosure>
    </Card>
    {busy && <div role="status"><Spinner size="small" label="Loading investigation" /><Button onClick={() => { generation.current++; busyRef.current = false; setBusy(false); setError("Loading cancelled. Only previously loaded rows are available; an unfinished result remains partial."); }}>Cancel loading</Button></div>}
    {run && <Card className={styles.section}>
      <Text as="h2" size={500} weight="semibold">Findings</Text>
      <Button icon={<SaveRegular />} onClick={() => { setSaveOpen(true); savePanel.current?.focus(); }}>Save Findings setup as template</Button>
      <Text>{run.execution.rows.length} rows loaded; {run.execution.complete ? "complete query result" : "incomplete inventory"}. Executed {new Date(run.execution.startedAt).toLocaleString()}.</Text>
      <Text>Showing 25 rows per display page. Previous/Next browses loaded rows; Load more/Load all fetches inventory.</Text>
      <Text>Executed scope: {describeScope(run.scope)}</Text>
      {run.canonical && <AttestationLauncher key={runId}
        disabled={stale || busy || !run.execution.complete || !!findings.error || !!kql.error}
        snapshot={{ resources: selected.size ? findings.resources.filter((resource) => selected.has(resource.key)) : findings.resources,
          selected: selected.size > 0, scope: run.scope, capturedAt: run.execution.startedAt,
          authoredDefinitionJson: run.authoredDefinitionJson, boundClausesJson: JSON.stringify(run.execution.clauses),
          batchSize: run.execution.pageSize, kql: kql.text }} />}
      {run.canonical && <Text>Attestations require a complete, current result and a copyable executed query. They use current owners of the chosen resources, even when the investigation queried creators.</Text>}
      {stale && <Text role="status">Investigation changed - run again. Continuation and follow-up are disabled for the previous result.</Text>}
      <div className={styles.row}><Button disabled={stale || busy || !run.execution.token} onClick={() => void continueRun(false)}>Load more</Button>
        <Button disabled={stale || busy || !run.execution.token} onClick={() => void continueRun(true)}>Load all results</Button></div>
      {run.summary ? !run.execution.complete ? <Text>Load all aggregate pages before displaying final maker counts.</Text> :
        <ResourceTable label="Maker resource breakdown" columns={summaryColumns} rows={findings.summaries} getRowId={(summary) => summary.makerId || "__missing__"}
          pageSize={25} pageResetKey={runId} exportDisabled
          scope="Complete combined maker counts across the executed environment scope. Separate inventory reads are not a transactional snapshot." /> : run.canonical ?
          <ResourceFindings key={layoutRevision} resources={findings.resources} selected={selected} disabled={stale || busy} complete={run.execution.complete} runId={runId}
            selectable={run.scope.investigationMode !== "query"}
            clauses={run.execution.clauses} batchSize={run.execution.pageSize} views={findingViews} onViewsChange={setFindingViews}
            onSelect={setSelected} onNotice={setNotice} onError={setError} /> :
          <><Text>Advanced/custom output is not a verified resource list for email follow-up.</Text><QueryResults execution={run.execution}
            columns={resultColumns(run.execution.rows, run.execution.clauses, undefined, ["properties.displayName", "type", "properties.environmentId"])}
            onError={setError} exportDisabled={stale || busy} persistView={false} pageSize={25} pageResetKey={runId} />
            <Button onClick={() => { invalidate(); setMode("basic"); setSpec(defaultResearchSpec()); setScope((s) => ({ ...s, exercise: "resources" })); }}>Use standard resource query for follow-up</Button></>}
    </Card>}
    {queryFirst ? reviewEnabled ? <MakerReview key={runId} resources={findings.resources} columnViews={findingViews} runId={runId}
      defaultDraft={followupDefaults} environmentScope={environmentScope} onNotice={setNotice} onError={setError} /> :
      <Card><Text>Run a current Basic query and load all results before preparing maker review. Advanced output and partial inventory cannot supply owner outreach.</Text><Button disabled>Prepare maker review</Button></Card> :
    <><section aria-label="Investigation follow-up"><FollowupPanel resources={findings.resources} selected={selected} complete={run?.execution.complete ?? false}
      runId={runId}
      title="Investigation follow-up draft" draft={followupDefaults} onDraftChange={setFollowupDefaults}
      columnViews={findingViews}
      enabled={followupEnabled} relationship={run?.scope.relationship ?? scope.relationship}
      environmentScope={environmentScope}
      makerName={maker && maker.id.toLowerCase() === run?.scope.makerId.toLowerCase() ? maker.displayName : undefined}
      onNotice={setNotice} onError={setError} /></section>
      {followupEnabled && run?.execution.complete ? <MakerOwnerFollowup key={runId} resources={findings.resources}
        makerId={run.scope.makerId} columnViews={findingViews} defaultDraft={followupDefaults}
        environmentScope={environmentScope} runId={runId} onNotice={setNotice} onError={setError} /> :
        <Card><Text>Owner-only simulation requires a current Basic resource investigation for one maker with all results loaded. Partial-copy consent does not enable simulation.</Text><Button disabled>Prepare owner follow-up</Button></Card>}
    </>}
    <Card className={styles.section}><Text as="h2" size={500} weight="semibold">Future actions</Text>
      <Text>Sharing, reassignment, deletion, quarantine, and blocking may be added where supported, with permission checks and explicit confirmation.</Text>
      <Button disabled>Resource actions - not available</Button></Card>
    <Dialog open={deleteOpen} onOpenChange={(_e, d) => setDeleteOpen(d.open)}><DialogSurface><DialogBody>
      <DialogTitle>Delete research template?</DialogTitle><DialogContent>{loaded?.name} will be removed from active configurations. Prior revisions are retained.</DialogContent>
      <DialogActions><Button onClick={() => setDeleteOpen(false)}>Cancel</Button><Button disabled={saving} onClick={async () => {
        if (!loaded || savingRef.current) return;
        savingRef.current = true; setSaving(true);
        try { await deleteMakerResearchQuery(loaded.id, loaded.revisionId ?? ""); setLibrary((items) => items.filter((item) => item.id !== loaded.id)); setLoaded(undefined); setDeleteOpen(false); setNotice("Template deleted. Current draft retained."); }
        catch (cause) { setError(`Template was not deleted: ${message(cause)}`); }
        finally { savingRef.current = false; setSaving(false); }
      }}>Delete</Button></DialogActions>
    </DialogBody></DialogSurface></Dialog>
  </div>;
}
