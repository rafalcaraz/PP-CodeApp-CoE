import { validateClausesValue } from "../../../data/clauseValidation";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid clause object.");
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("A required KQL field is missing.");
  return value;
}
function fields(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) throw new Error("Invalid KQL field list.");
  return value;
}
export function clausesToKql(clauses: unknown, table = "PowerPlatformResources", depth = 0): string {
  if (depth > 4) throw new Error("KQL copying supports at most four nested joins.");
  if (!/^[a-zA-Z_]\w*$/.test(table)) throw new Error("Unsupported table name.");
  const checked = validateClausesValue(clauses);
  if (!checked.ok) throw new Error(checked.message);
  const lines = checked.clauses.map((value) => {
    const c = record(value);
    switch (c.$type) {
      case "where": {
        const field = string(c.FieldName), op = string(c.Operator), values = fields(c.Values ?? []);
        if (["in", "in~", "!in", "!in~", "has_any", "has_all"].includes(op)) return `where ${field} ${op} (${values.join(", ")})`;
        if (["between", "!between"].includes(op) && values.length === 2) return `where ${field} ${op} (${values.join(" .. ")})`;
        if (values.length !== 1) throw new Error(`KQL copying cannot represent ${op} with ${values.length} values.`);
        return `where ${field} ${op} ${values[0]}`;
      }
      case "extend": return `extend ${string(c.FieldName)} = ${string(c.Expression)}`;
      case "project": return `project ${fields(c.FieldList).join(", ")}`;
      case "distinct": return `distinct ${fields(c.FieldList).join(", ")}`;
      case "take": return `take ${c.TakeCount}`;
      case "count": return "count";
      case "orderby": return `order by ${Object.entries(record(c.FieldNamesAscDesc)).map(([field, direction]) => {
        if (direction !== "asc" && direction !== "desc") throw new Error("Unsupported sort direction.");
        return `${field} ${direction}`;
      }).join(", ")}`;
      case "summarize": {
        const e = record(c.SummarizeClauseExpression), group = fields(e.FieldList ?? []);
        const aggregate = e.OperatorName === "count" ? `${typeof e.OperatorFieldName === "string" && e.OperatorFieldName ? `${e.OperatorFieldName} = ` : ""}count()` :
          e.OperatorName === "argmax" ? `arg_max(${string(e.OperatorFieldName)}, *)` : undefined;
        if (!aggregate) throw new Error("Unsupported aggregate for KQL copying.");
        return `summarize ${aggregate}${group.length ? ` by ${group.join(", ")}` : ""}`;
      }
      case "join": {
        const right = record(c.RightTable), kind = string(c.JoinKind);
        if (!["innerunique", "inner", "leftouter", "rightouter", "fullouter", "leftanti", "rightanti", "leftsemi", "rightsemi"].includes(kind)) throw new Error("Unsupported join kind for KQL copying.");
        const leftColumn = string(c.LeftColumnName), rightColumn = string(c.RightColumnName);
        if (![leftColumn, rightColumn].every((v) => /^[a-zA-Z_]\w*$/.test(v))) throw new Error("KQL join copying requires simple column identifiers.");
        return `join kind=${kind} (\n${clausesToKql(right.Clauses, string(right.TableName), depth + 1)}\n) on $left.${leftColumn} == $right.${rightColumn}`;
      }
      default: throw new Error("This clause cannot be copied as equivalent KQL.");
    }
  });
  return [table, ...lines.map((line) => `| ${line}`)].join("\n");
}
