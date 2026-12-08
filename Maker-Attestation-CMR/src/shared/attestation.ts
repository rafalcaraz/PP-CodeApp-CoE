import { createAttestationClient } from "@ppcoe/attestation-contract/client";
import { MicrosoftDataverseService } from "../../generated/services/MicrosoftDataverseService";

export const attestation = createAttestationClient(async (command) => {
  const result = await MicrosoftDataverseService.PerformUnboundAction("msftcsa_Attestation", {
    Request: JSON.stringify(command),
  });
  if (!result.success) throw result.error ?? new Error("Dataverse did not accept the attestation request.");
  if (typeof result.data?.Response !== "string") throw new Error("Dataverse returned an unsupported attestation response.");
  const response: unknown = JSON.parse(result.data.Response);
  return response;
});
