import type { AttestationChoice, AttestationResourceType } from "@ppcoe/attestation-contract";

const resourceLabels: Record<AttestationResourceType, string> = {
  "microsoft.powerapps/canvasapps": "Canvas app",
  "microsoft.powerapps/modeldrivenapps": "Model-driven app",
  "microsoft.powerapps/codeapps": "Code app",
  "microsoft.powerapps/apps": "App",
  "microsoft.powerautomate/cloudflows": "Cloud flow",
  "microsoft.powerautomate/agentflows": "Agent flow",
  "microsoft.powerautomate/m365agentflows": "Microsoft 365 agent flow",
  "microsoft.copilotstudio/agents": "Agent",
  "microsoft.powerpages/sites": "Power Pages site",
};

export const choiceLabels: Record<AttestationChoice, string> = { keep: "Keep", retire: "Retire", "not-mine": "Not mine" };
export const resourceLabel = (type: AttestationResourceType) => resourceLabels[type];

export function campaignFromLocation(location: Pick<Location, "search" | "hash">): string | undefined {
  const id = new URLSearchParams(location.search).get("campaignId") ??
    new URLSearchParams(location.hash.replace(/^#/, "")).get("campaignId");
  if (id === null) return undefined;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("This campaign link is invalid. Open the original link supplied by your administrator.");
  }
  return id.toLowerCase();
}
