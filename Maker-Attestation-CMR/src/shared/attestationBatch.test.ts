import { beforeEach, expect, it, vi } from "vitest";
import { createDataClient } from "@microsoft/managed-apps-common/dataClient";
const { execute, getClient } = vi.hoisted(() => ({ execute: vi.fn(), getClient: vi.fn() }));
vi.mock("@microsoft/managed-apps/data", () => ({
  getClient: (...args: unknown[]) => { getClient(...args); return { executeAsync: execute }; },
}));
import { attestationChangeset, batchDataSources, updateAttestationBatch, verifyChangesetResponse } from "./attestationBatch";
const id = "11111111-1111-4111-8111-111111111111";
const updates = [{ id, etag: 'W/"42"', changes: { msftcsa_decision: 937670000, msftcsa_comment: "Quotes \" & Unicode café\nnot a header" } }];
const receipt = "--batchresponse\r\nContent-Type: multipart/mixed;boundary=changesetresponse\r\n\r\n--changesetresponse\r\nContent-ID: 1\r\n\r\nHTTP/1.1 204 No Content\r\n\r\n--changesetresponse--\r\n--batchresponse--\r\n";
beforeEach(() => execute.mockReset());

it("uses the existing connector $batch endpoint and conditional PATCH bodies, never resource/delete operations", async () => {
  execute.mockResolvedValue({ success: true, data: receipt });
  await updateAttestationBatch(updates);
  const operation = execute.mock.calls[0][0].connectorOperation;
  expect(operation.tableName).toBe("commondataserviceforapps");
  expect(operation.operationName).toBe("ExecuteChangeset");
  expect(operation.parameters["Content-Type"]).toMatch(/^multipart\/mixed;boundary=batch_/);
  expect(operation.parameters.item).toContain(`PATCH /api/data/v9.1/msftcsa_attestationitems(${id}) HTTP/1.1\r\n`);
  expect(operation.parameters.item).toContain('If-Match: W/"42"\r\n');
  expect(operation.parameters.item).toContain(JSON.stringify(updates[0].changes));
  expect(operation.parameters.item).not.toContain("DELETE ");
  expect(batchDataSources.commondataserviceforapps.apis.ExecuteChangeset.path).toBe("/{connectionId}/api/data/v9.1/$batch");
});

it("exercises the installed SDK serializer and raw multipart response handling, not a mocked transport implementation", async () => {
  const send = vi.fn().mockResolvedValue({ status: 200, headers: { "content-type": "multipart/mixed;boundary=batchresponse" }, body: receipt });
  const client = createDataClient({
    dataSourcesInfo: batchDataSources,
    host: {
      sendHttpRequest: send, trackEvent: vi.fn(),
      getAppConnections: async () => ({ commondataserviceforapps: {
        apiId: "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps",
        connectionId: id, runtimeUrl: "https://example.azure-apihub.net/apim/commondataserviceforapps",
        datasetName: "https://example.crm.dynamics.com",
      } }),
    },
  });
  const request = attestationChangeset(updates);
  const result = await client.executeAsync({ connectorOperation: {
    tableName: "commondataserviceforapps", operationName: "ExecuteChangeset",
    parameters: { "Content-Type": request.contentType, Accept: "multipart/mixed", item: request.body },
  } });
  expect(result.success).toBe(true);
  expect(result.data).toBe(receipt);
  expect(send).toHaveBeenCalledOnce();
  const sent = send.mock.calls[0][0];
  expect(sent.url).toContain(`/${id}/api/data/v9.1/$batch`);
  expect(sent.method).toBe("POST");
  expect(sent.body).toBe(request.body);
  expect(sent.headers["Content-Type"]).toBe(request.contentType);
});

it("rejects malformed, failed and incomplete changesets instead of treating outer HTTP 200 as success", () => {
  expect(() => verifyChangesetResponse(receipt, 1)).not.toThrow();
  expect(() => verifyChangesetResponse(receipt.replace("204 No Content", "412 Precondition Failed"), 1)).toThrow("HTTP 412");
  expect(() => verifyChangesetResponse(receipt, 2)).toThrow("incomplete");
  expect(() => verifyChangesetResponse({}, 1)).toThrow("readable");
  expect(() => attestationChangeset([{ ...updates[0], etag: '*\r\nInjected: true' }])).toThrow();
  expect(() => attestationChangeset([updates[0], updates[0]])).toThrow("repeated");
});
