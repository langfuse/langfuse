import { describe, expect, it, vi } from "vitest";

// processToIngestionEvents records seen traces in Redis; no server runs in unit tests.
vi.mock("../redis/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../redis/redis")>()),
  redis: { set: vi.fn().mockResolvedValue("OK") },
}));

import {
  OtelIngestionProcessor,
  type ResourceSpan,
} from "../otel/OtelIngestionProcessor";
import { createIngestionEventSchema } from "./types";

// xAI counts cached tokens inside `text_tokens`, leaves reasoning out of
// `completion_tokens`, and counts it in `total_tokens`.
const cases = [
  {
    name: "Grok usage with cached and reasoning tokens",
    model: "grok-4.20-reasoning",
    usage: {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 150,
      prompt_tokens_details: { text_tokens: 100, cached_tokens: 40 },
      completion_tokens_details: { reasoning_tokens: 30 },
    },
    expected: {
      input: 60,
      input_cached_tokens: 40,
      output: 20,
      output_reasoning_tokens: 30,
      total: 150,
    },
  },
  {
    name: "Grok usage with reasoning but no cached tokens",
    model: "xai/grok-4.3",
    usage: {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 150,
      prompt_tokens_details: { text_tokens: 100 },
      completion_tokens_details: { reasoning_tokens: 30 },
    },
    expected: {
      input: 100,
      output: 20,
      output_reasoning_tokens: 30,
      total: 150,
    },
  },
  {
    name: "Grok usage without cached or reasoning tokens",
    model: "grok-4.20-non-reasoning",
    usage: {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      prompt_tokens_details: { text_tokens: 100, cached_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 0 },
    },
    expected: {
      input: 100,
      input_cached_tokens: 0,
      output: 20,
      output_reasoning_tokens: 0,
      total: 120,
    },
  },
  {
    // The AI gateway uploads Grok usage it already normalized.
    name: "Grok usage already in OpenAI's meaning",
    model: "grok-4.20-reasoning",
    usage: {
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      prompt_tokens_details: { cached_tokens: 40 },
      completion_tokens_details: { reasoning_tokens: 30 },
    },
    expected: {
      input: 60,
      input_cached_tokens: 40,
      output: 20,
      output_reasoning_tokens: 30,
      total: 150,
    },
  },
  {
    name: "the same usage from a non-xAI model",
    model: "gpt-4o",
    usage: {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 150,
      prompt_tokens_details: { text_tokens: 100, cached_tokens: 40 },
      completion_tokens_details: { reasoning_tokens: 30 },
    },
    expected: {
      input: 0,
      input_text_tokens: 100,
      input_cached_tokens: 40,
      output: 0,
      output_reasoning_tokens: 30,
      total: 150,
    },
  },
];

const ingestionSchema = createIngestionEventSchema();

describe("xAI Grok usage ingestion", () => {
  it.each(cases)("ingestion API: $name", ({ model, usage, expected }) => {
    const event = ingestionSchema.parse({
      id: "event-1",
      timestamp: "2026-12-08T10:00:00.000Z",
      type: "generation-create",
      body: {
        id: "generation-1",
        traceId: "trace-1",
        model,
        usageDetails: usage,
      },
    });

    expect(event.body).toMatchObject({ usageDetails: expected });
  });

  it.each(cases)(
    "OTEL ingestion events: $name",
    async ({ model, usage, expected }) => {
      const events = await createProcessor().processToIngestionEvents(
        generationSpan(model, usage),
      );
      const generation = events.find(
        (event) => event.type === "generation-create",
      );

      expect(ingestionSchema.parse(generation).body).toMatchObject({
        usageDetails: expected,
      });
    },
  );

  it.each(cases)("OTEL direct events: $name", ({ model, usage, expected }) => {
    const [event] = createProcessor().processToEvent(
      generationSpan(model, usage),
    );

    expect(event.providedUsageDetails).toEqual(expected);
  });
});

function createProcessor() {
  return new OtelIngestionProcessor({
    projectId: "project-1",
    publicKey: "pk-test",
    sdkName: "python",
    sdkVersion: "3.8.1",
  });
}

function generationSpan(model: string, usage: object): ResourceSpan[] {
  const attributes = {
    "langfuse.observation.type": "generation",
    "langfuse.observation.model.name": model,
    "langfuse.observation.usage_details": JSON.stringify(usage),
  };
  return [
    {
      scopeSpans: [
        {
          scope: { name: "langfuse-sdk", version: "3.8.1" },
          spans: [
            {
              traceId: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
              spanId: Buffer.from("0123456789abcdef", "hex"),
              name: "chat",
              kind: 1,
              startTimeUnixNano: "1752384000000000000",
              endTimeUnixNano: "1752384001000000000",
              attributes: Object.entries(attributes).map(([key, value]) => ({
                key,
                value: { stringValue: value },
              })),
              status: {},
            },
          ],
        },
      ],
    },
  ];
}
