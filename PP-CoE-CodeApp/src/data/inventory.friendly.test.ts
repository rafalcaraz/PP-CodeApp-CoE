import { describe, it, expect } from "vitest";
import {
  friendlyResourceType,
  shortResourceType,
  resourceTypeShort,
  friendlyConnectorName,
  friendlyFilterField,
  isSentinelField,
  CONNECTOR_FIELD,
  OPERATION_FIELD,
  ResourceType,
  isManagedApp,
  MANAGED_APP_SUBTYPE,
  readAppOrigin,
  appOriginLabel,
} from "./inventory";

describe("app origin metadata", () => {
  it.each<[Record<string, unknown>, string]>([
    [{ createdIn: "Copilot Studio" }, "CopilotStudio"],
    [{ origin: "CopilotStudio" }, "CopilotStudio"],
    [{ origin: "Copilot Studio" }, "CopilotStudio"],
    [{ origin: "managed-apps-cli", createdIn: "Copilot Studio" }, "managed-apps-cli"],
    [{ origin: "FutureSurface", createdIn: "DifferentFutureSurface" }, "FutureSurface"],
    [{ origin: " ", createdIn: " FutureSurface " }, "FutureSurface"],
    ...[undefined, null, false, 1, [], {}].map<[Record<string, unknown>, string]>((origin) =>
      [{ origin, createdIn: "Copilot Studio" }, "CopilotStudio"]),
    ...[undefined, null, false, 1, [], {}, " "].map<[Record<string, unknown>, string]>((createdIn) =>
      [{ createdIn }, ""]),
    [{}, ""],
  ])("resolves %j without changing the returned properties", (properties, expected) => {
    const raw = { properties }, before = structuredClone(raw);
    const origin = readAppOrigin(raw);
    expect(origin).toBe(expected);
    expect(appOriginLabel(origin)).toBe(expected === "CopilotStudio" ? "Copilot Studio" : expected || "Origin unavailable");
    expect(raw).toEqual(before);
  });
});

describe("friendlyResourceType", () => {
  it("returns a human label for each known resource type", () => {
    expect(friendlyResourceType(ResourceType.CanvasApp)).toMatch(/canvas/i);
    expect(friendlyResourceType(ResourceType.CloudFlow)).toMatch(/flow/i);
    expect(friendlyResourceType(ResourceType.CopilotStudioAgent)).toMatch(
      /agent|copilot/i,
    );
    expect(friendlyResourceType(ResourceType.Environment)).toMatch(
      /environment/i,
    );
  });

  it("falls back to the input string for unknown types", () => {
    expect(friendlyResourceType("microsoft.unknown/foo")).toContain("unknown");
  });

  it("names all app families without conflating managed and App Builder apps", () => {
    expect(friendlyResourceType(ResourceType.CodeApp)).toBe("Code and vibe apps");
    expect(friendlyResourceType(ResourceType.AppBuilderApp)).toBe("Managed and App Builder apps");
  });

  it("labels Power Pages for explicit preview selection and resource results", () => {
    expect(friendlyResourceType(ResourceType.PowerPagesSite)).toBe("Power Pages sites (Preview)");
    expect(shortResourceType(ResourceType.PowerPagesSite)).toBe("Power Pages site");
    expect(resourceTypeShort(ResourceType.PowerPagesSite)).toBe("Power Pages site (Preview)");
  });
});

describe("shortResourceType / resourceTypeShort", () => {
  it("uses the same exact managed-app classifier as governance and the Apps subtype picker", () => {
    expect(isManagedApp({ type: ResourceType.AppBuilderApp, subType: MANAGED_APP_SUBTYPE })).toBe(true);
    for (const app of [
      { type: ResourceType.AppBuilderApp, subType: "appBuilderApp" },
      { type: ResourceType.CodeApp, subType: MANAGED_APP_SUBTYPE },
      { type: ResourceType.AppBuilderApp }, { type: ResourceType.AppBuilderApp, subType: "MicrosoftApp" },
    ]) expect(isManagedApp(app)).toBe(false);
    expect(shortResourceType(ResourceType.AppBuilderApp, MANAGED_APP_SUBTYPE)).toBe("Managed app");
  });
  it.each([
    [ResourceType.CodeApp, "byocApp", "Code app"],
    [ResourceType.CodeApp, "vibeApp", "Vibe app"],
    [ResourceType.AppBuilderApp, "microsoftApp", "Managed app"],
    [ResourceType.AppBuilderApp, "appBuilderApp", "App Builder app"],
    [ResourceType.AppBuilderApp, undefined, "App"],
  ])("labels %s / %s as %s", (type, subType, label) => {
    expect(shortResourceType(type, subType)).toBe(label);
  });

  it("returns a short token for canvas apps", () => {
    expect(shortResourceType(ResourceType.CanvasApp).toLowerCase()).toContain(
      "canvas",
    );
    expect(resourceTypeShort(ResourceType.CanvasApp)).toBe(
      shortResourceType(ResourceType.CanvasApp),
    );
  });

  it("returns a short token for agents", () => {
    expect(
      shortResourceType(ResourceType.CopilotStudioAgent).toLowerCase(),
    ).toMatch(/agent/);
  });

  it("uses inclusive labels for resource-type selectors", () => {
    expect(resourceTypeShort(ResourceType.CodeApp)).toBe("Code / vibe");
    expect(resourceTypeShort(ResourceType.AppBuilderApp)).toBe("Managed / App Builder");
  });
});

describe("friendlyConnectorName", () => {
  it("returns a human name for known connectors", () => {
    // shared_sharepointonline → SharePoint, etc. Don't pin the exact string
    // (it can be tuned over time); just check we don't return the raw ID.
    expect(friendlyConnectorName("shared_sharepointonline")).not.toBe(
      "shared_sharepointonline",
    );
    expect(friendlyConnectorName("shared_sharepointonline")).toMatch(/share/i);
  });

  it("falls back to a cleaned-up version of the ID for unknown connectors", () => {
    const result = friendlyConnectorName("shared_someverynew");
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });
});

describe("sentinel field helpers", () => {
  it("isSentinelField recognizes both sentinels", () => {
    expect(isSentinelField(CONNECTOR_FIELD)).toBe(true);
    expect(isSentinelField(OPERATION_FIELD)).toBe(true);
    expect(isSentinelField("type")).toBe(false);
    expect(isSentinelField("properties.displayName")).toBe(false);
  });

  it("friendlyFilterField labels sentinels and passes other fields through", () => {
    expect(friendlyFilterField(CONNECTOR_FIELD)).toMatch(/connector/i);
    expect(friendlyFilterField(OPERATION_FIELD)).toMatch(/operation/i);
    expect(friendlyFilterField("properties.displayName")).toBe(
      "properties.displayName",
    );
  });
});
