import { describe, expect, it, vi } from "vitest";
import {
  OtelIngestionProcessor,
  type ResourceSpan,
} from "./OtelIngestionProcessor";

vi.mock("../redis/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../redis/redis")>()),
  redis: { set: vi.fn().mockResolvedValue("OK") },
}));

describe("OtelIngestionProcessor AI SDK usage details", () => {
  it.each([
    ["ai.generateText", "ai.generateText.doGenerate"],
    ["ai.streamText", "ai.streamText.doStream"],
  ])("does not count aggregate usage from %s", async (parentOp, childOp) => {
    const traceId = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
    const id = (n: number) => Buffer.alloc(8, n);
    const span = (
      n: number,
      operation: string,
      attributes: Record<string, string | number>,
      parent?: number,
    ) => ({
      traceId,
      spanId: id(n),
      ...(parent === undefined ? {} : { parentSpanId: id(parent) }),
      name: operation,
      kind: 1,
      startTimeUnixNano: "1700000000000000000",
      endTimeUnixNano: "1700000001000000000",
      attributes: Object.entries({
        "ai.operationId": operation,
        "operation.name": operation + " test-function",
        "ai.model.id": "test-model",
        ...attributes,
      }).map(([key, value]) => ({
        key,
        value:
          typeof value === "number"
            ? { intValue: value }
            : { stringValue: value },
      })),
    });
    const modelUsage = {
      "gen_ai.usage.input_tokens": 50,
      "gen_ai.usage.output_tokens": 20,
      "ai.usage.cachedInputTokens": 12,
    };
    const batch: ResourceSpan[] = [
      {
        scopeSpans: [
          {
            scope: { name: "ai" },
            spans: [
              // The child may be exported before the wrapper.
              span(2, childOp, modelUsage, 1),
              span(1, parentOp, { "ai.usage.cachedInputTokens": 12 }),
              // Nested wrappers also repeat their own model-call totals.
              span(3, parentOp, { "ai.usage.cachedInputTokens": 12 }, 1),
              span(4, childOp, modelUsage, 3),
              // Preserve a producer's explicit Langfuse usage and cost.
              span(5, parentOp, {
                "ai.usage.cachedInputTokens": 12,
                "langfuse.observation.usage_details": '{"input":77}',
                "langfuse.observation.cost_details": '{"total":0.5}',
              }),
              span(6, childOp, modelUsage),
            ],
          },
          {
            scope: { name: "other" },
            spans: [span(7, parentOp, { "gen_ai.usage.input_tokens": 8 })],
          },
        ],
      },
    ];
    const processor = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "pk-test",
      sdkName: "javascript",
      sdkVersion: "4.0.0",
    });
    const events = processor.processToEvent(batch);
    const legacyEvents = await processor.processToIngestionEvents(batch);
    expect(events).toHaveLength(7);
    const expectedUsage = [
      {},
      { input: 38, output: 20, input_cached_tokens: 12 },
      {},
      { input: 38, output: 20, input_cached_tokens: 12 },
      { input: 77 },
      { input: 38, output: 20, input_cached_tokens: 12 },
      { input: 8 },
    ];
    expectedUsage.forEach((usage, index) => {
      const spanId = id(index + 1).toString("hex");
      const cost = index === 4 ? { total: 0.5 } : {};
      const direct = events.find((event) => event.spanId === spanId);
      expect(direct).toMatchObject({
        modelName: "test-model",
        providedCostDetails: cost,
      });
      // RawUsageDetails normalizes an empty map to undefined.
      expect(direct.providedUsageDetails).toEqual(
        Object.keys(usage).length > 0 ? usage : undefined,
      );
      const legacy = legacyEvents.find(
        (event) => event.type !== "trace-create" && event.body.id === spanId,
      )?.body;
      expect(legacy).toMatchObject({ model: "test-model", costDetails: cost });
      expect(legacy).toHaveProperty("usageDetails", usage);
    });
    expect(
      events.find((event) => event.spanId === id(4).toString("hex")),
    ).toMatchObject({ parentSpanId: id(3).toString("hex") });
  });
});
