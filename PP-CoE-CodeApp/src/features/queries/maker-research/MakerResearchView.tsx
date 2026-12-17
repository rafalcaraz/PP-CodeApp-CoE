import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Badge, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DrawerBody, DrawerHeader, DrawerHeaderTitle, Field, Input, OverlayDrawer, Radio, RadioGroup, Spinner, Tab, TabList, Text, Textarea, makeStyles, tokens } from "@fluentui/react-components";
import { CopyRegular, DismissRegular, PersonSearchRegular, PlayRegular, SaveRegular } from "@fluentui/react-icons";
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
  steps: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 140px), 1fr))", gap: tokens.spacingHorizontalS, listStyleType: "none", padding: 0, margin: 0 },
  stepButton: { width: "100%", justifyContent: "flex-start", minHeight: "44px" },
  workspace: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0, paddingBlock: tokens.spacingVerticalM },
  heading: { margin: 0, width: "fit-content", ":focus-visible": { outlineOffset: "4px" } },
  guidance: { maxWidth: "72ch", overflowWrap: "anywhere" },
  footer: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: tokens.spacingHorizontalM, borderTop: `1px solid ${tokens.colorNeutralStroke2}`, paddingTop: tokens.spacingVerticalM },
  field: { minWidth: 0, flex: "1 1 240px" },
  muted: { color: tokens.colorNeutralForeground2 },
  code: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", overflow: "auto", maxHeight: "360px", fontFamily: tokens.fontFamilyMonospace },
});
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
interface ResearchRun { id: number; execution: Execution; scope: ResearchScope; canonical: boolean; summary: boolean; authoredDefinitionJson: string }
const initialScope: ResearchScope = { makerId: "", environmentIds: [], allEnvironments: false, relationship: "createdBy", agentsOnly: false, exercise: "resources" };
const steps = [
  { id: "scope", label: "Scope", heading: "Set the investigation scope" },
  { id: "query", label: "Query", heading: "Review and run your query" },
  { id: "findings", label: "Findings", heading: "Review findings" },
  { id: "followup", label: "Follow-up", heading: "Choose a follow-up" },
] as const;
type ResearchStep = (typeof steps)[number]["id"];
type ResearchTool = "library" | "template" | "details";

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
  const [step, setStep] = useState<ResearchStep>("scope");
  const [tool, setTool] = useState<ResearchTool>();
  const [customize, setCustomize] = useState(false);
  const [artifact, setArtifact] = useState<"kql" | "clauses" | "options">("kql");
  const artifactId = useId();
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const focusStep = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const generation = useRef(0), identityGeneration = useRef(0), busyRef = useRef(false), savingRef = useRef(false);
  const key = JSON.stringify({ scope, spec, mode, advancedText: mode === "advanced" ? advancedText : "", revision });
  const stale = !!run && run.execution.key !== key;
  const goTo = (next: ResearchStep) => {
    if (next === step) return;
    focusStep.current = true;
    setStep(next);
  };
  useEffect(() => {
    if (focusStep.current) {
      focusStep.current = false;
      stepHeading.current?.focus();
    }
  }, [step]);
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
      goTo("findings");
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
      setTool(undefined);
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
  const hasEnvironment = scope.allEnvironments || scope.environmentIds.length > 0;
  const needsMaker = !queryFirst && scope.exercise === "resources" && !scope.missingMaker;
  const scopeIssue = !hasEnvironment ? "Select at least one environment or explicitly choose All environments."
    : needsMaker && !GUID.test(scope.makerId) ? "Enter a maker GUID or resolve an exact email / UPN." : "";
  const attestationReady = !!run?.canonical && run.execution.complete && !stale && !busy && !findings.error && !kql.error && findings.resources.length > 0;
  const canFollowUp = attestationReady || (findings.resources.length > 0 && (followupEnabled || reviewEnabled));
  const followupIssue = !run ? "Run an investigation first."
    : stale ? "The scope or query changed. Run the investigation again."
    : busy ? "Wait for the current inventory request to finish."
    : findings.error ? "Findings could not be read. Resolve the error and rerun the investigation."
    : !run.canonical ? "Follow-up requires a Basic resource query, not Advanced output or a maker summary."
    : !run.execution.complete ? run.execution.token
      ? "Load all results before creating an attestation or preparing owner review."
      : "Inventory is incomplete. Rerun the query before preparing owner review or creating an attestation."
    : !findings.resources.length ? "No matching resources are available for follow-up."
    : kql.error ? "Creating an attestation requires a copyable executed query."
    : "This result does not have an eligible follow-up.";
  const matchingTemplates = library.filter((definition) => (!queryFirst || definition.exercise === "resources")
    && `${definition.name} ${definition.description}`.toLowerCase().includes(search.trim().toLowerCase()));
  const toolTitle = tool === "library" ? "Use a template" : tool === "details" ? "Query details" : "Save reusable template";
  const currentStep = steps.find((entry) => entry.id === step) ?? steps[0];
  const environmentScope = run?.scope.allEnvironments ? "all environments" : run?.scope.environmentIds.map((id) => `${environments.get(id) || "Environment"} (${id})`).join(", ") || "no executed scope";
  const runId = run ? `${run.id}:${run.execution.startedAt}:${run.execution.key}` : "";
  const summaryColumns: ViewColumn<MakerSummary>[] = [
    { id: "makerId", label: "Maker", value: (summary) => summary.makerId, render: (summary) =>
      <Button disabled={stale || busy || (!!summary.makerId && !GUID.test(summary.makerId))} onClick={() => {
        setMakerInput(summary.makerId); setMaker(undefined); setCandidates([]); identityGeneration.current++; setResolving(false);
        changeScope({ exercise: "resources", makerId: summary.makerId, missingMaker: !summary.makerId });
        goTo("query");
      }}>{summary.makerId ? <UserChip id={summary.makerId} showFullId clickable={false} avatarSize={0} /> :
        (run?.scope.relationship === "createdBy" ? "Creator unavailable" : "Owner unavailable")}</Button> },
    ...(["Apps", "Flows", "Agents", "Power Pages", "Total"] as const).map((family) => ({
      id: family, label: family, kind: "number" as const, value: (summary: MakerSummary) => summary[family],
    })),
  ];
  return <div className={styles.root}>
    <header className={styles.section}><Text as="h1" size={600} weight="semibold">Maker Research</Text>
      <Text className={styles.guidance}>Investigate Power Platform resources, review what you find, and decide whether to follow up. Running an investigation does not change resources or send email.</Text></header>
    <nav aria-label="Investigation steps"><ol className={styles.steps}>
      {steps.map(({ id, label }, index) => <li key={id}><Button className={styles.stepButton}
        appearance={step === id ? "primary" : "secondary"} aria-current={step === id ? "step" : undefined}
        disabled={busy && step !== id} onClick={() => goTo(id)}>{index + 1}. {label}</Button></li>)}
    </ol></nav>
    <div className={styles.workspace}>
      <h2 className={styles.heading} ref={stepHeading} tabIndex={-1}>{currentStep.heading}</h2>
    {!tool && (error || findings.error) && <div role="alert"><ErrorPane title="Maker Research needs attention" message={error || findings.error} />{error && <Button onClick={() => setError("")}>Dismiss</Button>}</div>}
    {!tool && notice && <Text role="status">{notice}</Text>}
    {step === "scope" && <div className={styles.section}>
      <Field label="Investigation approach"><RadioGroup value={queryFirst ? "query" : "maker"}
        onChange={(_event, data) => {
          identityGeneration.current++; setResolving(false); setCandidates([]);
          changeScope({ investigationMode: data.value === "query" ? "query" : "maker", exercise: "resources", missingMaker: false });
        }}>
        <Radio value="maker" label="Maker lookup — start with a person or summarize makers in scope" />
        <Radio value="query" label="Query-first discovery — find resources first, then review makers" />
      </RadioGroup></Field>
      <div className={styles.row}>
        {queryFirst ? <Button disabled={saving} onClick={() => {
          starter("resources");
          setScope((value) => ({ ...value, agentsOnly: true }));
          setSpec({ ...defaultResearchSpec(), resourceTypes: [ResourceType.CopilotStudioAgent], filters: [{ field: "properties.harness", op: "in~", value: "Standard" }] });
        }}>Standard-harness agents</Button> : <><Button disabled={saving} onClick={() => starter("summary")}>Makers in scope</Button>
        <Button disabled={saving} onClick={() => starter("resources", false)}>Maker in selected environments</Button>
        <Button disabled={saving} onClick={() => starter("resources", true)}>Maker across environments</Button></>}
        <Button onClick={() => setTool("library")}>Use a template</Button>
        {loaded && <Badge>{loaded.name}</Badge>}
      </div>
      {!queryFirst && <>{needsMaker && <><div className={styles.row}>
        <Field required label="Maker GUID or exact email / UPN" className={styles.field}
          hint="Enter a GUID directly, or resolve an exact email address before continuing.">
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
      </>}
      <div className={styles.row}>
        <Field label="Maker relationship"><RadioGroup layout="horizontal" value={scope.relationship}
          onChange={(_e, d) => changeScope({ relationship: d.value === "ownerId" ? "ownerId" : "createdBy" })}>
          <Radio value="createdBy" label="Created by" /><Radio value="ownerId" label="Currently owned by" />
        </RadioGroup></Field>
      </div></>}
      <Text weight="semibold">Environments (required)</Text>
      <Checkbox label="All environments (explicit opt-in)" checked={scope.allEnvironments} onChange={(_e, d) => changeScope({ allEnvironments: d.checked === true })} />
      {!scope.allEnvironments && <EnvironmentScopePicker environments={environments} selected={scope.environmentIds} onChange={(environmentIds) => changeScope({ environmentIds })} />}
      <Checkbox label="Copilot Studio agents only" checked={scope.agentsOnly} onChange={(_e, d) => {
        changeScope({ agentsOnly: d.checked === true }); setSpec((s) => ({ ...s, resourceTypes: d.checked ? [ResourceType.CopilotStudioAgent] : [...RESEARCH_TYPES] }));
      }} />
      <Text className={styles.muted}>Power Pages is preview and requires eligible admin access. Returned records are not proof of active usage; zero returned sites does not establish tenant-wide absence.</Text>
      <Text className={styles.muted}>First-party Dynamics agents with a schema name starting msdyn_ are excluded.</Text>
      <div className={styles.footer}><Text>{scopeIssue || "Scope is ready. Review your query next."}</Text>
        <Button appearance="primary" disabled={!!scopeIssue} onClick={() => goTo("query")}>Continue to query</Button></div>
    </div>}
    {step === "query" && <div className={styles.section}>
      <Text className={styles.guidance}>Run the query as shown, or customize the resource types and filters. Maker and environment limits come from your scope.</Text>
      <Text className={styles.guidance} weight="semibold">{describeScope(scope)}</Text>
      <Text>{mode === "basic" ? "Basic query" : "Advanced query (custom output)"} · {spec.resourceTypes.length} resource types · {spec.filters.length} filters</Text>
      <div className={styles.row}>
        <Button disabled={busy} aria-expanded={customize} onClick={() => setCustomize((value) => !value)}>{customize ? "Hide query editor" : "Customize query"}</Button>
        <Button onClick={() => setTool("details")}>Query details</Button>
        <Button onClick={() => setTool("template")}>Save reusable template</Button>
      </div>
      {customize && <div className={styles.section}>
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
      </div>}
      {compiled.error && <Text>{compiled.error}</Text>}
      {mode === "advanced" && scope.exercise === "summary" && <Text>Advanced output is custom: environment scope still applies, but return to Basic for the standard maker breakdown.</Text>}
      <div className={styles.footer}>
        <Button disabled={busy} onClick={() => goTo("scope")}>Back to scope</Button>
        <Button appearance="primary" icon={<PlayRegular />} disabled={busy || !!compiled.error} onClick={() => void execute()}>Run investigation</Button>
      </div>
    </div>}
    {busy && <div role="status"><Spinner size="small" label="Loading investigation" /><Button onClick={() => { generation.current++; busyRef.current = false; setBusy(false); setError("Loading cancelled. Only previously loaded rows are available; an unfinished result remains partial."); }}>Cancel loading</Button></div>}
    {step === "findings" && !run && <div className={styles.section}>
      <Text>No results yet. Set the scope and run a query to see matching resources here.</Text>
      <div><Button appearance="primary" onClick={() => goTo(scopeIssue ? "scope" : "query")}>{scopeIssue ? "Go to scope" : "Go to query"}</Button></div>
    </div>}
    {run && <div hidden={step !== "findings"}><div className={styles.section}>
      <Text>{run.execution.rows.length} rows loaded; {run.execution.complete ? "complete query result" : "incomplete inventory"}. Executed {new Date(run.execution.startedAt).toLocaleString()}.</Text>
      <Text className={styles.guidance}>Executed scope: {describeScope(run.scope)}</Text>
      {stale && step === "findings" && <Text role="status">Investigation changed - run again. Continuation and follow-up are disabled for the previous result.</Text>}
      <div className={styles.row}>
        {run.execution.token && <>
          <Button appearance="primary" disabled={stale || busy} onClick={() => void continueRun(true)}>Load all results</Button>
          <Button disabled={stale || busy} onClick={() => void continueRun(false)}>Load more</Button>
        </>}
        <Button icon={<SaveRegular />} onClick={() => setTool("template")}>Save Findings setup as template</Button>
      </div>
      <div className={styles.footer}>
        <Button disabled={busy} onClick={() => goTo("query")}>{stale ? "Go to query to rerun" : "Back to query"}</Button>
        <Text>{!canFollowUp ? followupIssue : run.execution.complete ? "Review your follow-up options next."
          : run.execution.token ? "Preview a partial draft, or load all results for attestation and owner review."
          : "Only a partial draft is available. Rerun to obtain a complete result."}</Text>
        <Button appearance={run.execution.token && !stale ? "secondary" : "primary"} disabled={!canFollowUp} onClick={() => goTo("followup")}>Continue to follow-up</Button>
      </div>
      {run.summary ? !run.execution.complete ? <Text>Load all aggregate pages before displaying final maker counts.</Text> :
        <ResourceTable label="Maker resource breakdown" columns={summaryColumns} rows={findings.summaries} getRowId={(summary) => summary.makerId || "__missing__"}
          pageSize={25} pageResetKey={runId} exportDisabled
          scope="Complete combined maker counts across the executed environment scope. Separate inventory reads are not a transactional snapshot." /> : run.canonical ?
          <ResourceFindings key={layoutRevision} visible={step === "findings"} resources={findings.resources} selected={selected} disabled={stale || busy} complete={run.execution.complete} runId={runId}
            selectable={run.scope.investigationMode !== "query"}
            clauses={run.execution.clauses} batchSize={run.execution.pageSize} views={findingViews} onViewsChange={setFindingViews}
            onSelect={setSelected} onNotice={setNotice} onError={setError} /> :
          <><Text>Advanced/custom output is not a verified resource list for email follow-up.</Text><QueryResults execution={run.execution}
            columns={resultColumns(run.execution.rows, run.execution.clauses, undefined, ["properties.displayName", "type", "properties.environmentId"])}
            onError={setError} exportDisabled={stale || busy} persistView={false} pageSize={25} pageResetKey={runId} />
            <Button onClick={() => { invalidate(); setMode("basic"); setSpec(defaultResearchSpec()); setScope((s) => ({ ...s, exercise: "resources" })); goTo("query"); }}>Use standard resource query for follow-up</Button></>}
    </div></div>}
    <section aria-label="Follow-up workspace" hidden={step !== "followup"}><div className={styles.section}>
    {run?.canonical && <section className={styles.section} aria-label="Durable attestation">
      <Text as="h3" size={400} weight="semibold">Create an attestation campaign</Text>
      <Text className={styles.guidance}>Create assignments for current owners of the chosen resources. This records a campaign in Dataverse; it does not send an email.</Text>
      {!attestationReady && <Text>{followupIssue}</Text>}
      <AttestationLauncher key={runId} disabled={!attestationReady}
        snapshot={{ resources: selected.size ? findings.resources.filter((resource) => selected.has(resource.key)) : findings.resources,
          selected: selected.size > 0, scope: run.scope, capturedAt: run.execution.startedAt,
          authoredDefinitionJson: run.authoredDefinitionJson, boundClausesJson: JSON.stringify(run.execution.clauses),
          batchSize: run.execution.pageSize, kql: kql.text }} />
    </section>}
    {!canFollowUp && !run?.canonical && <Text>{followupIssue}</Text>}
    {canFollowUp && <section className={styles.section} aria-label="Manual drafts and simulation">
    <Text as="h3" size={400} weight="semibold">Manual drafts and simulation</Text>
    {queryFirst ? reviewEnabled ? <MakerReview key={runId} visible={step === "followup"} resources={findings.resources} columnViews={findingViews} runId={runId}
      defaultDraft={followupDefaults} environmentScope={environmentScope} onNotice={setNotice} onError={setError} /> :
      <Text>Run a current Basic resource query and load all results to prepare maker review.</Text> :
    <>{followupEnabled && <section aria-label="Investigation follow-up"><FollowupPanel resources={findings.resources} selected={selected} complete={run?.execution.complete ?? false}
      runId={runId}
      title="Investigation follow-up draft" draft={followupDefaults} onDraftChange={setFollowupDefaults}
      columnViews={findingViews}
      enabled={followupEnabled} relationship={run?.scope.relationship ?? scope.relationship}
      environmentScope={environmentScope}
      makerName={maker && maker.id.toLowerCase() === run?.scope.makerId.toLowerCase() ? maker.displayName : undefined}
      onNotice={setNotice} onError={setError} /></section>}
      {followupEnabled && run?.execution.complete ? <MakerOwnerFollowup key={runId} resources={findings.resources}
        makerId={run.scope.makerId} columnViews={findingViews} defaultDraft={followupDefaults}
        environmentScope={environmentScope} runId={runId} onNotice={setNotice} onError={setError} /> :
        <Text>Owner-only simulation requires a current Basic resource investigation for one maker with all results loaded.</Text>}
    </>}
    </section>}
    <div className={styles.footer}><Button disabled={busy} onClick={() => goTo(run && !stale ? "findings" : scopeIssue ? "scope" : "query")}>
      {run && !stale ? "Back to findings" : scopeIssue ? "Go to scope" : "Go to query"}</Button>
      {canFollowUp && <Button onClick={() => setTool("template")}>Save reusable template</Button>}
    </div>
    </div></section>
    </div>
    <OverlayDrawer open={!!tool} aria-label={toolTitle} position="end" size="medium" onOpenChange={(_e, data) => { if (!data.open && !saving) setTool(undefined); }}>
      <DrawerHeader><DrawerHeaderTitle action={<Button appearance="subtle" icon={<DismissRegular />} aria-label="Close research tools" disabled={saving} onClick={() => setTool(undefined)} />}>
        {toolTitle}
      </DrawerHeaderTitle></DrawerHeader>
      <DrawerBody><div className={styles.section}>
      {tool === "library" && <>
        <Text>Templates supply reusable query settings, not maker or environment selections.</Text>
        <Field label="Search research templates"><Input value={search} onChange={(_e, d) => setSearch(d.value)} /></Field>
        {matchingTemplates.map((q) =>
          <div key={q.id}><Button onClick={() => { applyDefinition(q); setTool(undefined); }}>{q.name}</Button> <Text>{q.description}</Text></div>)}
        {!matchingTemplates.length && <Text>{library.length ? "No templates match this search and investigation approach."
          : "No personal research templates yet. You can start from an exercise on Scope."}</Text>}
      </>}
      {tool === "details" && <>
        <Text>{run && !stale ? "Executed query" : "Query preview"}. Options are separate inputs for starting a new query.</Text>
        <TabList aria-label="Query formats" selectedValue={artifact} onTabSelect={(_e, data) => {
          if (data.value === "kql" || data.value === "clauses" || data.value === "options") setArtifact(data.value);
        }}><Tab id={`${artifactId}-kql`} aria-controls={artifactId} value="kql">KQL</Tab>
          <Tab id={`${artifactId}-clauses`} aria-controls={artifactId} value="clauses">Clauses</Tab>
          <Tab id={`${artifactId}-options`} aria-controls={artifactId} value="options">Options</Tab></TabList>
        <div className={styles.section} role="tabpanel" id={artifactId} aria-labelledby={`${artifactId}-${artifact}`}>
        {artifact === "kql" ? <>
          {compiled.error || kql.error ? <Text>KQL unavailable: {compiled.error || kql.error}</Text> : <pre className={styles.code}>{kql.text}</pre>}
          <Button icon={<CopyRegular />} disabled={!!compiled.error || !!kql.error} onClick={() => void copy("KQL", kql.text)}>Copy KQL</Button>
        </> : artifact === "clauses" ? <>
          {compiled.error ? <Text>Clauses unavailable: {compiled.error}</Text> : <pre className={styles.code}>{JSON.stringify(shownClauses, null, 2)}</pre>}
          <Button icon={<CopyRegular />} disabled={!!compiled.error} onClick={() => void copy("Clauses array", JSON.stringify(shownClauses, null, 2))}>Copy clauses</Button>
        </> : <>
          <pre className={styles.code}>{JSON.stringify(options, null, 2)}</pre>
          <Button icon={<CopyRegular />} disabled={!Number.isInteger(spec.limit) || spec.limit < 1 || spec.limit > 500} onClick={() => void copy("Initial pagination options", JSON.stringify(options, null, 2))}>Copy Options</Button>
        </>}
        </div>
      </>}
      {tool === "template" && <>
        <Text>Save the query, column layouts and reusable wording. Maker and environment selections, findings and simulated progress are not saved. Remove any maker-specific wording before saving.</Text>
        {queryFirst && <>
          <Field label="Reusable admin message"><Textarea value={followupDefaults.message} onChange={(_event, data) => setFollowupDefaults((draft) => ({ ...draft, message: data.value }))} /></Field>
          <Field label="Reusable closing / team signature"><Textarea value={followupDefaults.signature} onChange={(_event, data) => setFollowupDefaults((draft) => ({ ...draft, signature: data.value }))} /></Field>
          <Text>These defaults initialize owner drafts. Individual owner edits are not saved.</Text>
        </>}
        <Field required label="Template name"><Input value={name} onChange={(_e, d) => setName(d.value)} /></Field>
        <Field label="Template description"><Textarea value={description} onChange={(_e, d) => setDescription(d.value)} /></Field>
        <div className={styles.row}><Button appearance="primary" icon={<SaveRegular />} disabled={saving || !name.trim()} onClick={() => void save(false)}>Save as new template</Button>
          {loaded && <><Button disabled={saving || !name.trim()} onClick={() => void save(true)}>Update template</Button><Button disabled={saving} onClick={() => setDeleteOpen(true)}>Delete template</Button></>}
        </div>
      </>}
      {notice && <Text role="status">{notice}</Text>}
      {error && <ErrorPane title="Maker Research needs attention" message={error} />}
      </div></DrawerBody>
    </OverlayDrawer>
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
