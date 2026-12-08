import { expect, it } from "vitest";
import { attestationCampaignLink, normalizeCmrAppUrl } from "./links";
const id = "11111111-1111-1111-1111-111111111111";
const base = `https://play.managedapps.cloud.microsoft/apps/${id}`;
it("builds a campaign hint only on a canonical CMR app play URL", () => {
  expect(attestationCampaignLink(base, id)).toBe(`${base}?campaignId=${id}`);
  for (const value of [
    `http://play.managedapps.cloud.microsoft/apps/${id}`, `https://example.test/apps/${id}`,
    `${base}?other=1`, `${base}#fragment`, `https://user@play.managedapps.cloud.microsoft/apps/${id}`,
    `https://play.managedapps.cloud.microsoft/apps/not-an-id`,
  ]) expect(() => normalizeCmrAppUrl(value)).toThrow();
  expect(() => attestationCampaignLink(base, "not-an-id")).toThrow("valid campaign ID");
});
