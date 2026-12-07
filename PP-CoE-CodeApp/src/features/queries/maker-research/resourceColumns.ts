import type { ResearchResource, ResourceFamily } from "./model";
import { readRowProperty } from "../../../shared/record-properties";
import { valueText, type TableView } from "../../../shared/resource-table";

export type ResearchViews = Partial<Record<ResourceFamily | "All", TableView>>;
export interface ResourceColumn {
  id: string;
  label: string;
  value: (resource: ResearchResource) => string;
}
const reported = (value: string) => value || "Not reported";
const subtypeLabels = new Map([
  ["byocApp", "Code app"], ["vibeApp", "Vibe app"], ["microsoftApp", "Managed app"], ["appBuilderApp", "App Builder app"],
]);
export const familyDetailColumns = (family: ResourceFamily): ResourceColumn[] => {
  switch (family) {
    case "Agents": return [{ id: "harness", label: "Harness", value: (r) => reported(r.harness) }];
    case "Apps": return [{ id: "subType", label: "App subtype", value: (r) => reported(subtypeLabels.get(r.subType) || r.subType) }];
    case "Flows": return [{ id: "state", label: "State", value: (r) => reported(r.state) }];
    case "Power Pages": return [
      { id: "state", label: "Status", value: (r) => reported(r.state) },
      { id: "siteVisibility", label: "Visibility", value: (r) => reported(r.siteVisibility) },
    ];
  }
};
export const emailColumns = (family: ResourceFamily): ResourceColumn[] => [
  { id: "name", label: "Resource", value: (r) => r.name },
  { id: "type", label: "Type", value: (r) => r.typeLabel },
  { id: "environment", label: "Environment", value: (r) => r.environment },
  ...familyDetailColumns(family),
];

export function configuredEmailColumns(family: ResourceFamily, views: ResearchViews): ResourceColumn[] {
  const view = views[family] ?? views.All;
  if (!view) return emailColumns(family);
  const builtins = new Map([
    ...emailColumns(family),
    { id: "creator", label: "Creator", value: (r: ResearchResource) => reported(r.createdBy) },
    { id: "owner", label: "Current owner", value: (r: ResearchResource) => reported(r.ownerId) },
    { id: "created", label: "Created", value: (r: ResearchResource) => reported(r.createdAt) },
    { id: "modified", label: "Modified", value: (r: ResearchResource) => reported(r.modifiedAt) },
  ].map((column) => [column.id, column]));
  return view.columns.flatMap((id) => {
    const custom = view.customColumns?.find((column) => column.id === id);
    if (custom) return [{ id, label: custom.label, value: (r: ResearchResource) => reported(valueText(readRowProperty(r, custom.path))) }];
    const column = builtins.get(id);
    return column ? [column] : [];
  });
}
