import { expect, it } from "vitest";
import { AttestationOwnerAccessError } from "@ppcoe/attestation-contract/crud";
import { attestationCreationFailure } from "./attestationErrors";

it("names the intended owner and frozen request while keeping vendor JSON out of the actionable banner", () => {
  const error = new AttestationOwnerAccessError({
    campaignId: "11111111-1111-4111-8111-111111111111",
    ownerObjectId: "22222222-2222-4222-8222-222222222222",
    ownerUserId: "33333333-3333-4333-8333-333333333333", acknowledged: 2, total: 39,
  }, '{"error":{"code":"0x80042f09","message":"Synthetic native owner error"}}');
  const result = attestationCreationFailure(error, () => "Example maker");
  expect(result.message).toContain("Example maker cannot receive an assignment");
  expect(result.message).toContain("Maker Attestation Maker");
  expect(result.message).toContain(error.campaignId);
  expect(result.message).toContain("2/39");
  expect(result.message).toContain("do not start another");
  expect(result.message).not.toContain('{"error"');
  expect(result.details).toBe(error.technicalDetails);
});
it("preserves ordinary errors and exposes nested native JSON only as optional technical details", () => {
  expect(attestationCreationFailure(new Error("Synthetic timeout"), () => undefined).message).toContain("Synthetic timeout");
  const raw = '{"error":{"code":"Example","message":"Synthetic connection denied"}}';
  const result = attestationCreationFailure({ message: raw }, () => undefined);
  expect(result.message).toContain("Synthetic connection denied");
  expect(result.message).not.toContain('"code"');
  expect(result.details).toBe(raw);
  expect(attestationCreationFailure(new Error("{malformed"), () => undefined).details).toBe("{malformed");
});
