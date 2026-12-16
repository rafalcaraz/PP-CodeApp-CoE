import type { AttestationSubmission } from "@ppcoe/attestation-contract";
import type { BulkReviewEntry, BulkReviewProgress } from "@ppcoe/attestation-contract/crud";
import { getUser } from "@microsoft/managed-apps/auth";
import { attestation } from "../../shared/attestation";

async function signedInIdentity() {
  const host = await getUser();
  const objectId = typeof host.objectId === "string" ? host.objectId.trim().toLowerCase() : "";
  const tenantId = typeof host.tenantId === "string" ? host.tenantId.trim().toLowerCase() : "";
  const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!guid.test(objectId) || !guid.test(tenantId)) {
    throw new Error("CMR did not identify your signed-in account. Reload the app and sign in before reviewing resources.");
  }
  const identity = await attestation.identity();
  if (identity.objectId !== objectId) {
    throw new Error("The Dataverse connection is not using your signed-in account. Reconnect with the same account; no reviews were loaded or submitted.");
  }
  return { ...identity, displayName: typeof host.fullName === "string" && host.fullName.trim() ? host.fullName.trim() : identity.displayName };
}

export async function loadReviews(campaignId?: string) {
  const identity = await signedInIdentity();
  await attestation.checkSchema(identity.canAdminister);
  const items = await attestation.mine(campaignId);
  if (items.some((item) => item.ownerId !== identity.objectId)) {
    throw new Error("The service returned assignments that do not match your signed-in account. No reviews are shown; contact your administrator.");
  }
  return { identity, items };
}

async function administrator() {
  const identity = await signedInIdentity();
  if (!identity.canAdminister) throw new Error("Your signed-in account does not have attestation administrator permissions.");
}

export async function loadCampaigns() {
  await administrator();
  return attestation.campaigns();
}

export async function loadCampaignItems(campaignId: string) {
  await administrator();
  return attestation.track(campaignId);
}

export async function reopenReview(itemId: string) {
  await administrator();
  return attestation.reopen(itemId);
}

export async function closeCampaign(campaignId: string) {
  await administrator();
  return attestation.close(campaignId);
}

export async function loadOutreach(campaignId: string) {
  await administrator();
  return attestation.loadOutreach(campaignId);
}

export async function saveOutreachTemplate(...args: Parameters<typeof attestation.saveOutreachTemplate>) {
  await administrator();
  return attestation.saveOutreachTemplate(...args);
}

export async function markOutreach(...args: Parameters<typeof attestation.markOutreach>) {
  await administrator();
  return attestation.markOutreach(...args);
}

export async function clearOutreach(...args: Parameters<typeof attestation.clearOutreach>) {
  await administrator();
  return attestation.clearOutreach(...args);
}

export async function submitReview(submission: AttestationSubmission) {
  await signedInIdentity();
  return attestation.submit(submission);
}

export async function submitReviews(entries: BulkReviewEntry[], options: {
  signal?: AbortSignal; onProgress?: (progress: BulkReviewProgress) => void;
} = {}) {
  await signedInIdentity();
  return attestation.submitMany(entries, options);
}
