import { createServer } from "node:http";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { env } from "@langfuse/shared/src/env";
import {
  OtelIngestionQueue,
  StorageServiceFactory,
  storageKeys,
} from "@langfuse/shared/src/server";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import {
  processOtelIngestion,
  type OtelIngestionRequest,
} from "@/src/server/otel/processOtelIngestion";

vi.mock(import("@langfuse/shared/src/server"), async (importOriginal) => ({
  ...(await importOriginal()),
  markProjectIngestFailure: vi.fn(),
}));

const config = {
  projectId: "project-id",
  publicKey: "public-key",
  sdkName: "test-sdk",
  sdkVersion: "1.0.0",
};

function processRequest(
  request: Omit<OtelIngestionRequest, "encodedBodyBytes">,
) {
  return processOtelIngestion({
    ...request,
    encodedBodyBytes: request.body.byteLength,
  });
}

describe("processOtelIngestion", () => {
  it("preserves the invalid content type response", async () => {
    await expect(
      processRequest({
        body: Buffer.from("{}"),
        contentType: "text/plain",
        config,
      }),
    ).resolves.toEqual({
      kind: "http",
      status: 400,
      body: { error: "Invalid content type" },
    });
  });

  it("preserves the malformed JSON response", async () => {
    await expect(
      processRequest({
        body: Buffer.from("{"),
        contentType: "application/json",
        config,
      }),
    ).resolves.toEqual({
      kind: "http",
      status: 400,
      body: { error: "Failed to parse OTel JSON Trace" },
    });
  });

  it("rejects spans that cannot be processed", async () => {
    await expect(
      processRequest({
        body: Buffer.from(
          JSON.stringify({
            resourceSpans: [
              {
                scopeSpans: [
                  {
                    scope: { name: "test-scope" },
                    spans: [{ name: "missing-ids" }],
                  },
                ],
              },
            ],
          }),
        ),
        contentType: "application/json",
        config,
      }),
    ).resolves.toMatchObject({
      kind: "http",
      status: 400,
      body: {
        error: expect.stringContaining("Invalid OTLP trace export"),
      },
    });
  });

  it("skips an empty export", async () => {
    await expect(
      processRequest({
        body: Buffer.from('{"resourceSpans":[]}'),
        contentType: "application/json",
        config,
      }),
    ).resolves.toEqual({ kind: "ok" });
  });

  describe("when S3 rejects the OTLP upload", () => {
    const span = {
      name: "test-span",
      traceId: "01".repeat(16),
      spanId: "02".repeat(8),
    };
    const body = Buffer.from(
      JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans: [span] }] }] }),
    );
    const handler = withMiddlewares({
      POST: async (_req, res) => {
        await processRequest({
          contentType: "application/json",
          config: { ...config, ingestionVersion: "4" },
          body,
        });
        res.end();
      },
    });
    let s3Error: { code: string; status: number };
    let putRequests = 0;
    const s3 = createServer((request, response) => {
      if (request.method === "PUT") putRequests++;
      request.resume();
      response.writeHead(s3Error.status, { "content-type": "application/xml" });
      response.end(
        `<Error><Code>${s3Error.code}</Code><Message>Test upload failure</Message></Error>`,
      );
    });

    beforeAll(async () => {
      await new Promise<void>((resolve) => s3.listen(0, "127.0.0.1", resolve));
      const address = s3.address();
      if (!address || typeof address === "string") {
        throw new Error("Expected a local S3 fixture port");
      }
      const storage = StorageServiceFactory.getInstance({
        bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
        credentials: storageKeys("test-access-key", "test-secret-key"),
        endpoint: `http://127.0.0.1:${address.port}`,
        region: "us-east-1",
        forcePathStyle: true,
        awsSse: undefined,
        awsSseKmsKeyId: undefined,
        maxAttempts: 1,
        useAzureBlob: false,
        useGoogleCloudStorage: false,
        useOCIObjectStorage: false,
      });
      vi.spyOn(StorageServiceFactory, "getInstance").mockReturnValue(storage);
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      s3.closeAllConnections();
      await new Promise<void>((resolve) => s3.close(() => resolve()));
    });

    it.each([
      { code: "InternalError", status: 500, expected: 503 },
      { code: "BadGateway", status: 502, expected: 503 },
      { code: "ServiceUnavailable", status: 503, expected: 503 },
      { code: "GatewayTimeout", status: 504, expected: 503 },
      { code: "AccessDenied", status: 403, expected: 500 },
      { code: "BadRequest", status: 400, expected: 500 },
      { code: "SlowDown", status: 503, expected: 503, retryAfter: "2" },
    ])("responds to $code with HTTP $expected", async (failure) => {
      s3Error = failure;
      putRequests = 0;
      const queue = vi
        .spyOn(OtelIngestionQueue, "getInstance")
        .mockReturnValue(null);
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: "POST",
        url: "/api/public/otel/v1/traces",
      });

      await handler(req, res);

      expect(putRequests).toBe(1);
      expect(res._getStatusCode()).toBe(failure.expected);
      expect(res.getHeader("Retry-After")).toBe(failure.retryAfter);
      expect(queue).not.toHaveBeenCalled();
    });
  });
});
