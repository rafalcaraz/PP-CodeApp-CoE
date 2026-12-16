const requiredColumns = [
  "msftcsa_retirementstate", "msftcsa_responserevision", "msftcsa_retirementobservation", "msftcsa_observedresponserevision",
  "msftcsa_description", "msftcsa_targetdate", "msftcsa_campaigntargetdate",
  "msftcsa_notificationstatus", "msftcsa_notificationrequestedon", "msftcsa_notificationrequestkey", "msftcsa_notificationrecipients",
  "msftcsa_resourcenavigation",
] as const;

export function campaignBackendUpgrade(error: unknown): string | null {
  function missingColumn(value: unknown, depth = 0): string | undefined {
    if (depth > 4) return;
    if (typeof value === "string") {
      const missing = /Could not find a property named ['"]([^'"]+)['"]/i.exec(value)?.[1]?.toLowerCase();
      if (missing && requiredColumns.some((column) => column === missing)) return missing;
      if (value.trim().startsWith("{")) {
        try { return missingColumn(JSON.parse(value), depth + 1); } catch { return; }
      }
    } else if (value && typeof value === "object") {
      if ("message" in value) {
        const missing = missingColumn(value.message, depth + 1);
        if (missing) return missing;
      }
      if ("error" in value) return missingColumn(value.error, depth + 1);
    }
  }
  const missing = missingColumn(error);
  return missing ? `The connected Dataverse environment is missing ${missing}. This campaign console requires the matching table schema; npm run dev starts the frontend only and does not install Dataverse columns. An administrator must apply the reviewed schema before using this version. No custom plug-in or workflow is required. Refresh after the approved upgrade; refreshing alone cannot add the missing column. Campaign mutations and retirement checks are disabled. This failed read did not delete or change campaign records.` : null;
}
