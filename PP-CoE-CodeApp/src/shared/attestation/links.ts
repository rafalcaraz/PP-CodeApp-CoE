const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeCmrAppUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error("Enter the CMR app's HTTPS play URL."); }
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname !== "play.managedapps.cloud.microsoft" ||
    url.port || url.username || url.password || url.search || url.hash ||
    parts.length !== 2 || parts[0] !== "apps" || !GUID.test(parts[1])) {
    throw new Error("Use the CMR app's play URL: https://play.managedapps.cloud.microsoft/apps/<app-id>, without extra parameters.");
  }
  return `${url.origin}/apps/${parts[1].toLowerCase()}`;
}

export function attestationCampaignLink(appUrl: string, campaignId: string): string {
  if (!GUID.test(campaignId)) throw new Error("Cannot create a link without a valid campaign ID.");
  const url = new URL(normalizeCmrAppUrl(appUrl));
  url.searchParams.set("campaignId", campaignId.toLowerCase());
  return url.href;
}
