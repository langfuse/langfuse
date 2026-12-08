import { describe, expect, it } from "vitest";

import { createIngestionEventSchema } from "./types";

// xAI counts cached tokens inside `text_tokens`, leaves reasoning out of
// `completion_tokens`, and counts it in `total_tokens`.
const rawGrokUsage = {
  prompt_tokens: 100,
  completion_tokens: 20,
  total_tokens: 150,
  prompt_tokens_details: { text_tokens: 100, cached_tokens: 40 },
  completion_tokens_details: { reasoning_tokens: 30 },
};

const cases = [
  {
    name: "Grok usage with cached and reasoning tokens",
    model: "grok-4.20-reasoning",
    usage: rawGrokUsage,
    expected: {
      input: 60,
      input_cached_tokens: 40,
      output: 20,
      output_reasoning_tokens: 30,
      total: 150,
    },
  },
  {
    name: "Grok usage without cached or reasoning tokens",
    model: "xai/grok-4.20-non-reasoning",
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
    usage: rawGrokUsage,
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

describe("generation usage ingestion", () => {
  it.each(cases)("reads $name", ({ model, usage, expected }) => {
    const event = createIngestionEventSchema().parse({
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

  it("reads Grok usage on legacy observation events", () => {
    const event = createIngestionEventSchema().parse({
      id: "event-1",
      timestamp: "2026-12-08T10:00:00.000Z",
      type: "observation-create",
      body: {
        id: "generation-1",
        traceId: "trace-1",
        type: "GENERATION",
        model: "grok-4.20-reasoning",
        usageDetails: rawGrokUsage,
      },
    });

    expect(event.body).toMatchObject({ usageDetails: cases[0].expected });
  });
});
