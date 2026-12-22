import { describe, expect, it } from "vitest";

import {
  OtelIngestionProcessor,
  type ResourceSpan,
} from "./OtelIngestionProcessor";

function createAiSdkSpan(attributes: Record<string, unknown>): ResourceSpan {
  return {
    resource: { attributes: [] },
    scopeSpans: [
      {
        scope: { name: "ai", version: "6.0.230" },
        spans: [
          {
            traceId: Buffer.from("0102030405060708090a0b0c0d0e0f10", "hex"),
            spanId: Buffer.from("0102030405060708", "hex"),
            name: "ai.generateText.doGenerate",
            kind: 1,
            startTimeUnixNano: "1700000000000000000",
            endTimeUnixNano: "1700000001000000000",
            attributes: Object.entries(attributes).map(([key, value]) => ({
              key,
              value:
                typeof value === "number"
                  ? { intValue: value }
                  : { stringValue: String(value) },
            })),
            status: {},
          },
        ],
      },
    ],
  };
}

describe("OtelIngestionProcessor AI SDK cacheWriteTokens", () => {
  it("records ai.usage.inputTokenDetails.cacheWriteTokens as input_cache_creation and subtracts from input", () => {
    const events = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "pk-test",
      sdkName: "javascript",
      sdkVersion: "4.0.0",
    }).processToEvent([
      createAiSdkSpan({
        "ai.operationId": "ai.generateText.doGenerate",
        "gen_ai.request.model": "gpt-5",
        "gen_ai.usage.input_tokens": 10_000,
        "gen_ai.usage.output_tokens": 200,
        "ai.usage.cachedInputTokens": 1_000,
        "ai.usage.inputTokenDetails.cacheWriteTokens": 8_000,
      }),
    ]);

    expect(events).toHaveLength(1);
    expect(events[0].providedUsageDetails).toMatchObject({
      input: 1_000,
      input_cached_tokens: 1_000,
      input_cache_creation: 8_000,
      output: 200,
    });
  });

  it("handles stringified ai.usage.inputTokenDetails.cacheWriteTokens", () => {
    const events = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "pk-test",
      sdkName: "javascript",
      sdkVersion: "4.0.0",
    }).processToEvent([
      createAiSdkSpan({
        "ai.operationId": "ai.generateText.doGenerate",
        "gen_ai.request.model": "gpt-5",
        "gen_ai.usage.input_tokens": 5_000,
        "gen_ai.usage.output_tokens": 100,
        "ai.usage.inputTokenDetails.cacheWriteTokens": "2000",
      }),
    ]);

    expect(events).toHaveLength(1);
    expect(events[0].providedUsageDetails).toMatchObject({
      input: 3_000,
      input_cache_creation: 2_000,
      output: 100,
    });
  });
});
