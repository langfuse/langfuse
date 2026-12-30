import { afterEach, describe, expect, it, vi } from "vitest";

import {
  OtelIngestionProcessor,
  withoutPublicFlags,
} from "@langfuse/shared/src/server";
import {
  processOtelIngestion,
  type OtelIngestionRequest,
} from "@/src/server/otel/processOtelIngestion";

const config = {
  projectId: "project-id",
  publicKey: "public-key",
  sdkName: "test-sdk",
  sdkVersion: "1.0.0",
};

function processRequest(
  request: Omit<OtelIngestionRequest, "encodedBodyBytes" | "canPublishTraces">,
  canPublishTraces = true,
) {
  return processOtelIngestion({
    canPublishTraces,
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

  describe("public flag", () => {
    afterEach(() => vi.restoreAllMocks());

    /** ingestedSpan sends one span with the attributes and returns what the worker reads from the queued export. */
    async function ingestedSpan(
      attributes: unknown[],
      canPublishTraces: boolean,
    ) {
      const publish = vi
        .spyOn(OtelIngestionProcessor.prototype, "publishToOtelIngestionQueue")
        .mockResolvedValue(undefined as never);
      const span = {
        traceId: "0af7651916cd43dd8448eb211c80319c",
        spanId: "b7ad6b7169203331",
        name: "span",
        startTimeUnixNano: "1700000000000000000",
        endTimeUnixNano: "1700000001000000000",
        attributes: [
          { key: "user.id", value: { stringValue: "user-1" } },
          ...attributes,
        ],
      };

      await processRequest(
        {
          body: Buffer.from(
            JSON.stringify({
              resourceSpans: [{ scopeSpans: [{ spans: [span] }] }],
            }),
          ),
          contentType: "application/json",
          config,
        },
        canPublishTraces,
      );

      const [event] = new OtelIngestionProcessor(config).processToEvent(
        publish.mock.calls[0][0],
      );
      return event;
    }

    it.each([
      [
        "langfuse.trace.public",
        { key: "langfuse.trace.public", value: { boolValue: true } },
      ],
      [
        "langfuse.public",
        { key: "langfuse.public", value: { stringValue: "true" } },
      ],
      [
        "an array key",
        { key: ["langfuse.trace.public"], value: { boolValue: true } },
      ],
      [
        "a prototype key",
        JSON.parse(
          '{"key":"__proto__","value":{"stringValue":{"langfuse.trace.public":true}}}',
        ),
      ],
    ])(
      "keeps the span but not the flag sent as %s without publish permission",
      async (_label, attribute) => {
        const event = await ingestedSpan([attribute], false);

        expect(event.userId).toBe("user-1");
        expect(event.public).toBeFalsy();
      },
    );

    it("counts only the dropped flags that were set to true", () => {
      const spans = [
        { boolValue: true },
        { stringValue: "true" },
        { boolValue: false },
        { stringValue: "false" },
      ].map((value) => ({
        traceId: Buffer.alloc(16, 1),
        spanId: Buffer.alloc(8, 1),
        name: "span",
        kind: 1,
        attributes: [{ key: "langfuse.trace.public", value }],
      }));

      const result = withoutPublicFlags([{ scopeSpans: [{ spans }] }]);

      expect(result.droppedCount).toBe(2);
      expect(result.resourceSpans).toEqual([
        {
          scopeSpans: [
            { spans: spans.map((span) => ({ ...span, attributes: [] })) },
          ],
        },
      ]);
    });

    it("keeps the flag with publish permission", async () => {
      const event = await ingestedSpan(
        [{ key: "langfuse.trace.public", value: { boolValue: true } }],
        true,
      );

      expect(event.public).toBe(true);
    });
  });
});
