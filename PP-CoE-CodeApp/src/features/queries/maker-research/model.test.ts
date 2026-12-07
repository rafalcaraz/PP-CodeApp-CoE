import { describe, expect, it } from "vitest";
import { canonicalResources, compileResearch, defaultResearchSpec, familyQuery, makerSummaries, researchResources, SITE_TYPE, type ResearchScope } from "./model";
import { clausesToKql } from "./kql";
import { buildFollowup, copyFormattedEmail } from "./followup";
import { vi } from "vitest";
import { readRowProperty } from "../../../shared/record-properties";
import type { ResearchViews } from "./resourceColumns";

const makerId = "11111111-1111-1111-1111-111111111111";
const environmentId = "22222222-2222-2222-2222-222222222222";
const scope = (patch: Partial<ResearchScope> = {}): ResearchScope => ({ makerId, environmentIds: [environmentId], relationship: "createdBy", allEnvironments: false, agentsOnly: false, exercise: "resources", ...patch });
const item = (name = "App", env = environmentId, type = "microsoft.powerapps/canvasapps") =>
  ({ name: "same-id", type, properties: { displayName: name, environmentId: env, createdBy: makerId } });

describe("Maker Research query binding", () => {
  it("binds query-first resource criteria to environments without residual maker or attribution predicates", () => {
    const spec = { ...defaultResearchSpec(), filters: [{ field: "properties.harness", op: "in~", value: "Standard" }] };
    const query = clausesToKql(compileResearch(scope({ investigationMode: "query", missingMaker: true }), spec));
    expect(query).toContain("tostring(properties.environmentId)");
    expect(query).toContain("properties.harness");
    expect(query).toContain("'Standard'");
    expect(query).not.toContain(makerId);
    expect(query).not.toContain("isempty(tostring(properties.createdBy))");
    expect(() => compileResearch(scope({ investigationMode: "query", makerId: "", allEnvironments: false, environmentIds: [] }), spec)).toThrow("environment");
    expect(() => compileResearch(scope({ investigationMode: "query", exercise: "summary" }), spec)).toThrow("resource query");
    expect(() => compileResearch(scope({ makerId: "" }), spec)).toThrow("maker");
  });
  it("requires a selected environment and maker, with explicit all-environments opt-in", () => {
    expect(() => compileResearch(scope({ environmentIds: [] }), defaultResearchSpec())).toThrow("environment");
    expect(() => compileResearch(scope({ makerId: "" }), defaultResearchSpec())).toThrow("maker");
    const clauses = compileResearch(scope({ environmentIds: [], allEnvironments: true }), defaultResearchSpec());
    expect(clausesToKql(clauses)).not.toContain("where tostring(properties.environmentId)");
    expect(clausesToKql(clauses)).toContain(makerId);
  });
  it("binds owner rather than creator and includes Power Pages, while agents-only is an outer constraint", () => {
    const normal = clausesToKql(compileResearch(scope({ relationship: "ownerId" }), defaultResearchSpec()));
    expect(normal).toContain(`where tostring(properties.ownerId) =~ '${makerId}'`);
    expect(normal).not.toContain("where tostring(properties.createdBy)");
    expect(normal).toContain(SITE_TYPE);
    expect(normal).toContain("!startswith 'msdyn_'");
    expect(clausesToKql(compileResearch(scope({ agentsOnly: true }), defaultResearchSpec())).split("\n")[1])
      .toBe("| where type in~ ('microsoft.copilotstudio/agents')");
  });
  it("accepts Default environment identifiers and leaves Advanced aggregate output custom", () => {
    const query = clausesToKql(compileResearch(scope({ environmentIds: [`Default-${environmentId}`] }), defaultResearchSpec()));
    expect(query).toContain(`'default-${environmentId}'`);
    const custom = clausesToKql(compileResearch(scope({ exercise: "summary" }), defaultResearchSpec(), [{ $type: "count" }]));
    expect(custom).toContain("| count");
    expect(custom).not.toContain("resourceCount = count()");
  });
  it("does not require a maker for the environment breakdown and handles the missing identity bucket", () => {
    const query = clausesToKql(compileResearch(scope({ makerId: "", exercise: "summary" }), defaultResearchSpec()));
    expect(query).toContain("resourceCount = count() by makerId, resourceFamily");
    expect(query).not.toContain(`=~ '${makerId}'`);
    expect(clausesToKql(compileResearch(scope({ exercise: "summary", allEnvironments: true }), defaultResearchSpec()))).not.toContain("where tostring(properties.environmentId)");
    expect(clausesToKql(compileResearch(scope({ makerId: "", missingMaker: true }), defaultResearchSpec())))
      .toContain("isempty(tostring(properties.createdBy)) == true");
  });
  it("rejects bound custom filters rather than saving or executing stale identities", () => {
    const bound = { $type: "where" as const, FieldName: "properties.ownerId", Operator: "==", Values: ["'someone'"] };
    expect(() => compileResearch(scope(), defaultResearchSpec(), [bound]))
      .toThrow("controls");
    expect(() => compileResearch(scope(), { ...defaultResearchSpec(), limit: 501 })).toThrow("API batch size");
  });
  it("binds a normalized environment set identically in clauses and KQL, including maker summaries", () => {
    const defaultId = `Default-${environmentId}`;
    const selected = scope({ exercise: "summary", makerId: "", environmentIds: [defaultId.toUpperCase(), ` {${environmentId}} `, environmentId] });
    const clauses = compileResearch(selected, defaultResearchSpec());
    expect(clauses).toContainEqual({
      $type: "where", FieldName: "tostring(properties.environmentId)", Operator: "in~",
      Values: [`'${environmentId}'`, `'${defaultId.toLowerCase()}'`],
    });
    expect(clausesToKql(clauses)).toContain(`where tostring(properties.environmentId) in~ ('${environmentId}', '${defaultId.toLowerCase()}')`);
    expect(clausesToKql(clauses)).toContain("resourceCount = count() by makerId, resourceFamily");
    expect(() => compileResearch(scope({ environmentIds: [environmentId, "not-an-environment"] }), defaultResearchSpec())).toThrow("valid environment IDs");
  });
  it("projects only investigation fields for canonical detail results", () => {
    expect(clausesToKql(canonicalResources(compileResearch(scope(), defaultResearchSpec())))).toContain("| project resourceId = name, resourceType = type");
  });
  it("copies separate family queries without dropping maker/environment predicates or the canonical detail projection", () => {
    const base = canonicalResources(compileResearch(scope(), defaultResearchSpec()));
    const agents = familyQuery(base, "Agents");
    expect(agents[0]).toEqual({ $type: "where", FieldName: "type", Operator: "in~", Values: ["'microsoft.copilotstudio/agents'"] });
    expect(agents.slice(1)).toEqual(base);
    expect(clausesToKql(agents)).toContain(`where tostring(properties.createdBy) =~ '${makerId}'`);
    expect(clausesToKql(agents)).toContain("harness = tostring(properties.harness)");
    expect(clausesToKql(familyQuery(base, "Flows"))).toContain("'microsoft.powerautomate/m365agentflows'");
  });
});
describe("Maker Research result identity and summaries", () => {
  it("keeps the same ID in separate environments and deduplicates identical records only", () => {
    const rows = researchResources([item(), item(), item("App", "other-env"), item("Site", environmentId, SITE_TYPE)], new Map([[environmentId, "Default"]]));
    expect(rows).toHaveLength(3);
    expect(rows[0].environment).toBe("Default");
    expect(rows[2].typeLabel).toBe("Power Pages site");
    expect(() => researchResources([item(), item("Conflicting name")], new Map())).toThrow("Conflicting");
    expect(() => researchResources([{ name: "bad" }], new Map())).toThrow("missing");
  });
  it("uses explicit projection aliases rather than depending on dynamic-property column naming", () => {
    const resources = researchResources([{
      resourceId: "app", resourceType: "microsoft.powerapps/canvasapps", resourceName: "Expense app",
      environmentId, createdBy: makerId, ownerId: "owner", createdAt: "2026-01-01", modifiedAt: "2026-02-01",
    }], new Map([[environmentId, "Default"]]));
    expect(resources[0]).toMatchObject({ id: "app", name: "Expense app", createdBy: makerId, ownerId: "owner", environment: "Default", modifiedAt: "2026-02-01" });
  });
  it("normalizes type-specific projected and nested metadata without inventing state when it is absent", () => {
    const rows = researchResources([
      { resourceId: "agent", resourceType: "microsoft.copilotstudio/agents", environmentId, harness: "Standard" },
      { resourceId: "flow", resourceType: "microsoft.powerautomate/cloudflows", environmentId, state: "Activated" },
      { name: "legacy", type: "microsoft.powerautomate/cloudflows", properties: { environmentId, flowState: "Stopped" } },
      { ...item(), properties: { ...item().properties, subType: "vibeApp" } },
      item("Site", environmentId, SITE_TYPE),
    ], new Map());
    expect(rows[0].harness).toBe("Standard");
    expect(rows[1].state).toBe("Activated");
    expect(rows[2].state).toBe("Stopped");
    expect(rows[3].subType).toBe("vibeApp");
    expect(rows[4]).toMatchObject({ state: "", siteVisibility: "", harness: "" });
  });
  it("retains returned properties for inspection/custom paths without automatically serializing them", () => {
    const raw = { ...item(), properties: { ...item().properties, futureProperty: { score: 0, enabled: false } } };
    const resources = researchResources([raw, structuredClone(raw)], new Map());
    expect(resources).toHaveLength(1);
    expect(readRowProperty(resources[0], "properties.futureProperty.score")).toBe(0);
    expect(readRowProperty(resources[0], "properties.futureProperty.enabled")).toBe(false);
    expect(JSON.stringify(resources[0])).not.toContain("futureProperty");
    const query = clausesToKql(canonicalResources(compileResearch(scope(), defaultResearchSpec())));
    expect(query).toContain(", properties");
    const reordered = { ...raw, properties: { futureProperty: { enabled: false, score: 0 },
      createdBy: makerId, environmentId, displayName: "App" } };
    expect(researchResources([raw, reordered], new Map())).toHaveLength(1);
    expect(() => researchResources([raw, { ...raw, properties: { ...raw.properties, futureProperty: { score: 1, enabled: false } } }], new Map())).toThrow("Conflicting");
  });
  it("pivots complete grouped rows without losing missing creators or zero families", () => {
    const result = makerSummaries([
      { makerId, resourceFamily: "Apps", resourceCount: 5 }, { makerId, resourceFamily: "Agents", resourceCount: 2 },
      { makerId: "", resourceFamily: "Power Pages", resourceCount: 1 },
    ]);
    expect(result[0]).toMatchObject({ Apps: 5, Flows: 0, Agents: 2, "Power Pages": 0, Total: 7 });
    expect(result[1]).toMatchObject({ makerId: "", Total: 1 });
    expect(() => makerSummaries([{ makerId, resourceFamily: "Apps", resourceCount: "5" }])).toThrow("invalid shape");
    expect(() => makerSummaries([
      { makerId, resourceFamily: "Apps", resourceCount: 5 }, { makerId, resourceFamily: "Apps", resourceCount: 5 },
    ])).toThrow("repeated groups");
  });
});
describe("KQL copying follows the clause contract", () => {
  it("renders nested joins, projections, list filters, and supported aggregate shapes", () => {
    const kql = clausesToKql([
      { $type: "where", FieldName: "type", Operator: "in~", Values: ["'a'", "'b'"] },
      { $type: "extend", FieldName: "env", Expression: "tostring(properties.environmentId)" },
      { $type: "join", JoinKind: "leftouter", LeftColumnName: "env", RightColumnName: "env", RightTable: {
        TableName: "PowerPlatformResources", Clauses: [{ $type: "project", FieldList: ["env = name"] }],
      } },
      { $type: "summarize", SummarizeClauseExpression: { OperatorName: "argmax", OperatorFieldName: "modified", FieldList: ["env"] } },
      { $type: "distinct", FieldList: ["env"] }, { $type: "take", TakeCount: 10 },
    ]);
    expect(kql).toContain("where type in~ ('a', 'b')");
    expect(kql).toContain("on $left.env == $right.env");
    expect(kql).toContain("summarize arg_max(modified, *) by env");
    expect(() => clausesToKql([{ $type: "unknown" }])).toThrow();
    expect(() => clausesToKql([{ $type: "where", FieldName: "name", Operator: "==", Values: ["'a'", "'b'"] }])).toThrow("cannot represent");
  });
});
describe("Manual follow-up output", () => {
  it("escapes custom labels/values and guards spreadsheet headers without losing nested zero values", () => {
    const resources = researchResources([{ ...item(), properties: { ...item().properties, settings: [{ score: 0, text: "<script>example</script>" }] } }], new Map());
    const columnViews: ResearchViews = { All: { version: 1, columns: ["custom:zero", "custom:text"], widths: {}, filters: {}, customColumns: [
      { id: "custom:zero", path: "properties.settings.0.score", label: "=Score", kind: "number" },
      { id: "custom:text", path: "properties.settings.0.text", label: "<Header>", kind: "string" },
    ] } };
    const draft = buildFollowup(resources, { relationship: "createdBy", message: "", signature: "", partial: false, selected: false, columnViews });
    expect(draft.html).toContain("<td>0</td>");
    expect(draft.html).toContain("&lt;Header&gt;");
    expect(draft.html).toContain("&lt;script&gt;example&lt;/script&gt;");
    expect(draft.csv).toContain("'=Score");
    expect(draft.plain).toContain("0 | <script>example</script>");
  });
  it("uses chosen visible/custom columns in email and CSV, with per-type overrides and safe duplicate titles", () => {
    const resources = researchResources([
      { ...item("App"), properties: { ...item("App").properties, extra: '=SUM(1,2)', enabled: false } },
      { ...item("Flow", environmentId, "microsoft.powerautomate/cloudflows"), properties: { ...item("Flow").properties, status: "Activated" } },
    ], new Map());
    const views: ResearchViews = {
      All: { version: 1, columns: ["name", "custom:extra", "custom:flag", "inspect"], widths: {}, filters: {},
        customColumns: [
          { id: "custom:extra", path: "properties.extra", label: "Resource", kind: "string" },
          { id: "custom:flag", path: "properties.enabled", label: "Enabled", kind: "boolean" },
        ] },
      Flows: { version: 1, columns: ["state", "name", "select"], widths: {}, filters: {} },
    };
    const draft = buildFollowup(resources, { relationship: "createdBy", message: "", signature: "", partial: false, selected: false, columnViews: views });
    expect(draft.groups.find((group) => group.family === "Apps")?.columns.map((column) => column.label)).toEqual(["Resource", "Resource", "Enabled"]);
    expect(draft.groups.find((group) => group.family === "Flows")?.columns.map((column) => column.label)).toEqual(["State", "Resource"]);
    expect(draft.html).toContain("<td>false</td>");
    expect(draft.html).toContain("Activated");
    expect(draft.plain).toContain("Resource | Resource | Enabled");
    expect(draft.plain).not.toContain("Environment");
    expect(draft.csv).toContain("Resource (2)");
    expect(draft.csv).toContain("'=SUM(1,2)");
    expect(draft.csv).toContain("false");
    expect(draft.csv).not.toContain("futureProperty");
    expect(draft.html).not.toContain("<th>Inspect</th>");
    expect(draft.html).not.toContain("<th>Select</th>");
  });
  it("summarizes the executed scope, counts containing environments, and shows 15 rows independently per resource type", () => {
    const agents = Array.from({ length: 16 }, (_, n) => ({
      name: `agent-${n}`, type: "microsoft.copilotstudio/agents",
      properties: { displayName: `Agent ${n}`, environmentId, harness: "Standard" },
    }));
    const flows = Array.from({ length: 16 }, (_, n) => ({
      name: `flow-${n}`, type: "microsoft.powerautomate/cloudflows",
      properties: { displayName: `Flow ${n}`, environmentId: "other-env", status: "Activated" },
    }));
    const resources = researchResources([...agents, ...flows, item("App"), item("Site", environmentId, SITE_TYPE)], new Map());
    const draft = buildFollowup(resources, { name: "Alex", environmentScope: "all environments", relationship: "createdBy", message: "Please review.", signature: "Admins", partial: false, selected: false });
    expect(draft.introduction).toContain("16 agents, 1 app, 16 flows, 1 Power Pages site");
    expect(draft.introduction).toContain("across 2 environments containing these resources");
    expect(draft.scope).toContain("Investigation scope: all environments");
    expect(draft.greeting).toBe("Hello Alex,");
    expect(draft.groups.map((group) => group.preview.length)).toEqual([15, 1, 15, 1]);
    expect(draft.plain).toContain("Showing 15 of 16 agents");
    expect(draft.plain).toContain("Showing 15 of 16 flows");
    expect(draft.groups[0].columns.map((column) => column.label)).toContain("Harness");
    expect(draft.groups[2].columns.map((column) => column.label)).toContain("State");
    expect(draft.html).toContain("<td>Standard</td>");
    expect(draft.html).toContain("<td>Activated</td>");
    expect(draft.html).toContain("<td>Not reported</td>");
    expect(draft.plain).not.toContain("Agent 15 |");
    expect(draft.plain).not.toContain("Flow 15 |");
    expect(draft.csv).toContain("Agent 15,");
    expect(draft.csv).toContain("Flow 15,");
    expect(draft.csv).not.toContain("microsoft.powerautomate/");
  });
  it("caps previews at 15, keeps the full CSV, and labels owner/partial/selected scope honestly", () => {
    const resources = Array.from({ length: 18 }, (_, n) => ({ ...researchResources([item(`App ${n}`)], new Map())[0], key: `${n}` }));
    const result = buildFollowup(resources, { relationship: "ownerId", message: "Please review.", signature: "Admins", partial: true, selected: true });
    expect(result.preview).toHaveLength(15);
    expect(result.csv).toContain("App 17");
    expect(result.plain).toContain("currently owned by you");
    expect(result.plain).toContain("Partial inventory");
    expect(result.plain).toContain("Selected subset");
    expect(result.plain).toContain("counts are not full totals");
    expect(result.plain).toContain("Showing 15 of 18");
    expect(result.plain).not.toContain("attached");
    expect(result.greeting).toBe("Hello,");
  });
  it("uses friendly app subtypes but retains unknown metadata as text", () => {
    const resources = researchResources([
      { ...item("Vibe"), properties: { ...item("Vibe").properties, subType: "vibeApp" } },
      { ...item("Other"), name: "other-id", properties: { ...item("Other").properties, subType: "constructor" } },
    ], new Map());
    const draft = buildFollowup(resources, { relationship: "createdBy", environmentScope: "Default", message: "", signature: "", partial: false, selected: false });
    expect(draft.plain).toContain("Vibe app");
    expect(draft.plain).toContain("constructor");
    expect(draft.scope).toContain("Investigation scope: Default.");
    expect(draft.introduction).toContain("across 1 environment containing");
  });
  it("escapes clipboard HTML and neutralizes spreadsheet formulas without mutating inventory", () => {
    const resources = researchResources([item('=HYPERLINK("https://example.test")\n<script>')], new Map([[environmentId, "@environment"]]));
    const result = buildFollowup(resources, { name: "<Alex>", relationship: "createdBy", message: "<img onerror=alert(1)>", signature: "Team", partial: false, selected: false });
    expect(result.html).not.toContain("<script>");
    expect(result.html).toContain("&lt;Alex&gt;");
    expect(result.html).toContain("&lt;img");
    expect(result.csv).toContain("'=HYPERLINK");
    expect(result.csv).toContain("'@environment");
    expect(resources[0].name.startsWith("=")).toBe(true);
  });
  it("reports lack of rich clipboard support instead of silently reporting formatted success", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    await expect(copyFormattedEmail("<p>Hi</p>", "Hi")).rejects.toThrow("unavailable");
    vi.unstubAllGlobals();
  });
});
