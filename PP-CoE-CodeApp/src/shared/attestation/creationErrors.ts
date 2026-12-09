import { AttestationOwnerAccessError } from "@ppcoe/attestation-contract/crud";

export function attestationCreationFailure(error: unknown, ownerName: (id: string) => string | undefined) {
  if (error instanceof AttestationOwnerAccessError) {
    return {
      message: `${ownerName(error.ownerObjectId) || error.ownerObjectId} cannot receive an assignment yet. An administrator must provision Maker Attestation Maker (owned Item Read/Write), or equivalent privileges. Request ${error.campaignId} is retained; ${error.acknowledged}/${error.total} assignment creates acknowledged. Retry this same request after provisioning; do not start another campaign.`,
      details: error.technicalDetails,
    };
  }
  const raw = error instanceof Error ? error.message :
    error && typeof error === "object" && "message" in error ? String(error.message) : "Attestation creation failed.";
  let message = raw, details = "";
  if (raw.trim().startsWith("{")) {
    details = raw;
    message = "Dataverse rejected campaign creation. Expand Technical details for the reported error.";
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && "error" in parsed &&
        parsed.error && typeof parsed.error === "object" && "message" in parsed.error &&
        typeof parsed.error.message === "string") message = parsed.error.message;
    } catch { /* Preserve malformed vendor payloads in the technical details, not the banner. */ }
  }
  return { message: `${message} Retry keeps the same request. A preparing campaign may already exist; do not start another.`, details };
}
