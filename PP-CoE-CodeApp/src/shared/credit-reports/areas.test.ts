import { describe, expect, it } from "vitest";
import { creditReportAreas } from "./areas";
import type { CreditReportRow } from "./types";

const row = (cells: Record<string, string>): CreditReportRow => ({
  date: "2026-11-01", environmentId: "env", environmentName: "Example", first: 1, second: 0, cells,
});

describe("report area availability", () => {
  it("distinguishes omitted columns, empty cells and populated values without inventing classifications", () => {
    const areas = creditReportAreas("FeatureDetailsPerResource", ["Feature", "ResourceType", "LLMModel"],
      [row({ Feature: "opaque-feature", ResourceType: "", LLMModel: " model-a " }), row({ Feature: "Answers", ResourceType: "  " })]);
    expect(areas.find((area) => area.column === "Feature")).toMatchObject({ present: true, populated: 2, rows: 2 });
    expect(areas.find((area) => area.column === "ResourceType")).toMatchObject({ present: true, populated: 0 });
    expect(areas.find((area) => area.column === "LLMModel")).toMatchObject({ present: true, populated: 1 });
    expect(areas.find((area) => area.column === "TenantID")).toMatchObject({ present: false, populated: 0 });
  });
  it("keeps funding fields separate and counts explicit zero and negative quantities as reported", () => {
    const areas = creditReportAreas("BillingDetailsPerEnvironment", ["CapacityPackCreditsConsumed", "AllocatedCapacityPackCredits"],
      [row({ CapacityPackCreditsConsumed: "0.00", AllocatedCapacityPackCredits: "0.00" }), row({ CapacityPackCreditsConsumed: "-1.25" })]);
    expect(areas.find((area) => area.column === "CapacityPackCreditsConsumed")).toMatchObject({ populated: 2 });
    expect(areas.find((area) => area.column === "AllocatedCapacityPackCredits")).toMatchObject({ populated: 1 });
    expect(areas.some((area) => area.column === "Feature")).toBe(false);
    expect(creditReportAreas("FeatureDetailsPerResource", ["Feature"], []).find((area) => area.column === "Feature"))
      .toMatchObject({ present: true, populated: 0, rows: 0 });
  });
});
