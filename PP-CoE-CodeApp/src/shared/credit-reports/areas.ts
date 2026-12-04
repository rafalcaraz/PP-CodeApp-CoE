import type { CreditReportRow, ReportName } from "./types";

const resourceAreas = [
  { column: "Product", label: "Product", meaning: "Reported product scope; not proof of complete product billing." },
  { column: "ResourceID", label: "Resource identity", meaning: "Join with environment ID to current inventory. Names are labels, not identities." },
  { column: "ResourceType", label: "Resource type", meaning: "Use only the reported type or a verified inventory match; not every resource is an agent." },
  { column: "Feature", label: "Feature", meaning: "Reported consumption driver. Opaque identifiers remain unresolved." },
  { column: "ScenarioName", label: "Scenario", meaning: "AppStudio identifies reported build credits, not total app lifecycle cost. Workflows is a usage category, not verified flow identity." },
  { column: "Channel", label: "Channel", meaning: "Reported channel, not evidence of licensing coverage." },
  { column: "ToolUsed", label: "Tool", meaning: "Reported tool, not proof of a dependency or allocation to its caller." },
  { column: "LLMModel", label: "Model", meaning: "Describes only rows with a reported model, not the whole workload." },
  { column: "KnowledgeSources", label: "Knowledge source", meaning: "Reported knowledge-source detail; missing values are unknown." },
  { column: "HarnessType", label: "Harness", meaning: "Available only where the service reports it." },
] as const;
const fundingAreas = [
  { column: "EntitlementID", label: "Entitlement", meaning: "Environment-level funding scope, not a resource or agent classification." },
  { column: "BillingPolicyId", label: "Billing policy", meaning: "Reported policy identifier. An empty GUID does not establish a configured policy." },
  { column: "CapacityPackCreditsConsumed", label: "Capacity-pack consumption", meaning: "Consumed credits on BilledDate, not currency or remaining capacity." },
  { column: "PayGoConsumedQuantity", label: "PAYG consumption", meaning: "Environment-level reported quantity; no per-resource PAYG allocation is available." },
  { column: "AllocatedCapacityPackCredits", label: "Allocation snapshot", meaning: "Latest reported allocation, never summed across dates as consumption or interpreted as remaining balance." },
] as const;
const commonAreas = [
  { column: "EnvironmentID", label: "Environment", meaning: "Identifies the reported environment; missing activity does not mean zero." },
  { column: "EnvironmentType", label: "Environment type", meaning: "Platform environment type is not a Dev/Test/UAT/Prod assignment." },
  { column: "TenantID", label: "Reported tenant", meaning: "A file claim. Missing tenant identity requires explicit scope assignment, not filename inference." },
  { column: "BillingPlatform", label: "Billing platform", meaning: "Reported platform, when populated; do not infer one from other fields." },
] as const;

export function creditReportAreas(name: ReportName, columns: readonly string[], rows: readonly CreditReportRow[]) {
  return [...commonAreas, ...(name === "FeatureDetailsPerResource" ? resourceAreas : fundingAreas)].map((area) => ({
    ...area,
    present: columns.includes(area.column),
    populated: rows.filter((row) => !!row.cells[area.column]?.trim()).length,
    rows: rows.length,
  }));
}
