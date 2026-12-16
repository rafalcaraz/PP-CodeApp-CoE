import { expect, it } from "vitest";
import type { AttestationCampaignView, AttestationItemView } from "@ppcoe/attestation-contract";
import { buildAttestationEmailDraft } from "./emailDraft";

const campaign: AttestationCampaignView = {
  campaignId: "11111111-1111-4111-8111-111111111111", title: "Synthetic campaign", instructions: "Review <these> & reply.",
  targetDate: "2027-01-31", description: "PRIVATE DESCRIPTION", queryText: "PRIVATE QUERY", scopeJson: "PRIVATE SCOPE",
  phase: "active", populationMode: "app-snapshot", expectedItems: 26, capturedAt: null, createdAt: "2026-01-01",
};
const recipient = { objectId: "22222222-2222-4222-8222-222222222222", displayName: "Maker <One>", email: "one@example.invalid" };
const item: AttestationItemView = {
  itemId: "33333333-3333-4333-8333-333333333333", campaignId: campaign.campaignId, campaignTitle: campaign.title,
  instructions: campaign.instructions!, resourceId: "44444444-4444-4444-8444-444444444444", resourceName: "Example <app>",
  resourceType: "microsoft.powerapps/canvasapps", environmentId: "55555555-5555-4555-8555-555555555555",
  environmentName: "Synthetic environment", cycle: 1, isCurrent: true, ownerId: recipient.objectId,
  choice: null, comment: "PRIVATE COMMENT", submittedAt: null, campaignPhase: "active",
};
const appUrl = "https://play.managedapps.cloud.microsoft/apps/66666666-6666-4666-8666-666666666666";

it("includes every resource and a separate CMR response link while escaping HTML and excluding admin data", () => {
  const resources = Array.from({ length: 26 }, (_, i) => ({ ...item, itemId: `item-${i}`, resourceName: `App ${i} <script>` }));
  const draft = buildAttestationEmailDraft(campaign, recipient, resources, appUrl);
  expect(draft.resources).toHaveLength(26);
  expect(draft.html).toContain("App 25 &lt;script&gt;");
  expect(draft.html).not.toContain("<script>");
  expect(draft.html).toContain("Maker &lt;One&gt;");
  expect(draft.plain).toContain("App 25 <script>");
  expect(draft.plain).toContain(`https://make.powerapps.com/environments/${item.environmentId}/apps/${item.resourceId}/details`);
  expect(draft.plain).toContain(`Review and attest: ${appUrl}?campaignId=${campaign.campaignId}`);
  expect(draft.html).toContain("Review and attest</a>");
  expect(draft.plain).toContain("2027");
  expect(draft.plain + draft.html).not.toMatch(/PRIVATE (DESCRIPTION|QUERY|SCOPE|COMMENT)/);
});
it("makes portal fallbacks, unavailable destinations and missing response links explicit", () => {
  const draft = buildAttestationEmailDraft(campaign, recipient, [
    { ...item, resourceType: "microsoft.powerapps/modeldrivenapps" },
    { ...item, itemId: "managed", resourceType: "microsoft.powerapps/apps", navigation: { schemaVersion: 1, subType: "microsoftApp" } },
    { ...item, itemId: "site", resourceType: "microsoft.powerpages/sites" },
  ], "");
  expect(draft.plain).toContain("Browse apps in this environment");
  expect(draft.html).toContain("Open My Managed Apps");
  expect(draft.plain).toContain("https://managedapps.cloud.microsoft/");
  expect(draft.resources[2].link.kind).toBe("unavailable");
  expect(draft.plain).toContain("Review link not configured");
  expect(draft.makerLink).toBeNull();
});
it("rejects another maker, campaign, history or empty assignment set instead of quietly filtering it", () => {
  for (const rows of [[], [{ ...item, ownerId: campaign.campaignId }], [{ ...item, isCurrent: false }],
    [{ ...item, campaignId: recipient.objectId }]]) {
    expect(() => buildAttestationEmailDraft(campaign, recipient, rows, appUrl)).toThrow("current assignments");
  }
});
