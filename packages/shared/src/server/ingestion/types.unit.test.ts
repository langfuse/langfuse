import { describe, it, expect } from "vitest";
import { UsageDetails, usage } from "./types";

describe("OpenAI usage schemas with nested cache_write_tokens_details", () => {
  it("normalizes Responses usage with nested cache_write_tokens_details and splits by TTL", () => {
    const parsed = UsageDetails.parse({
      input_tokens: 1557,
      input_tokens_details: {
        cached_tokens: 0,
        cache_write_tokens: 1529,
        cache_write_tokens_details: {
          ttl_30m_tokens: 0,
          ttl_12h_tokens: 1529,
        },
      },
      output_tokens: 5,
      output_tokens_details: {
        reasoning_tokens: 0,
      },
      total_tokens: 1562,
    });

    expect(parsed).toEqual({
      input: 28,
      input_cached_tokens: 0,
      input_cache_write_30m_tokens: 0,
      input_cache_write_12h_tokens: 1529,
      output: 5,
      output_reasoning_tokens: 0,
      total: 1562,
    });
  });

  it("produces identical counts regardless of key order, partial remainder, or absent aggregate", () => {
    const reversed = UsageDetails.parse({
      input_tokens: 1000,
      input_tokens_details: {
        cache_write_tokens_details: {
          ttl_30m_tokens: 200,
          ttl_12h_tokens: 300,
        },
        cache_write_tokens: 500,
      },
      output_tokens: 50,
      total_tokens: 1050,
    });
    expect(reversed).toEqual({
      input: 500,
      input_cache_write_30m_tokens: 200,
      input_cache_write_12h_tokens: 300,
      output: 50,
      total: 1050,
    });

    const partial = UsageDetails.parse({
      input_tokens: 1000,
      input_tokens_details: {
        cache_write_tokens: 600,
        cache_write_tokens_details: {
          ttl_30m_tokens: 200,
          ttl_12h_tokens: 300,
        },
      },
      output_tokens: 50,
      total_tokens: 1050,
    });
    expect(partial).toEqual({
      input: 400,
      input_cache_write_tokens: 100,
      input_cache_write_30m_tokens: 200,
      input_cache_write_12h_tokens: 300,
      output: 50,
      total: 1050,
    });

    const withoutAggregate = UsageDetails.parse({
      input_tokens: 1000,
      input_tokens_details: {
        cached_tokens: 100,
        cache_write_tokens_details: {
          ttl_30m_tokens: 200,
          ttl_12h_tokens: 300,
        },
      },
      output_tokens: 50,
      total_tokens: 1050,
    });
    expect(withoutAggregate).toEqual({
      input: 400,
      input_cached_tokens: 100,
      input_cache_write_30m_tokens: 200,
      input_cache_write_12h_tokens: 300,
      output: 50,
      total: 1050,
    });
  });

  it("handles nested details on Chat Completions and ignores unknown nested detail records", () => {
    const parsed = UsageDetails.parse({
      prompt_tokens: 1000,
      completion_tokens: 50,
      total_tokens: 1050,
      prompt_tokens_details: {
        cached_tokens: 100,
        cache_write_tokens: 300,
        cache_write_tokens_details: {
          ttl_30m_tokens: 100,
          ttl_12h_tokens: 200,
        },
        future_nested_details: {
          some_bucket: 42,
        },
      },
      completion_tokens_details: {
        reasoning_tokens: 10,
        future_output_details: {
          some_bucket: 5,
        },
      },
    });

    expect(parsed).toEqual({
      input: 600,
      input_cached_tokens: 100,
      input_cache_write_30m_tokens: 100,
      input_cache_write_12h_tokens: 200,
      output: 40,
      output_reasoning_tokens: 10,
      total: 1050,
    });
  });

  it("ignores unknown non-integer and deeply nested fields inside token details instead of falling back to raw usage", () => {
    const parsed = UsageDetails.parse({
      input_tokens: 1000,
      output_tokens: 50,
      total_tokens: 1050,
      input_tokens_details: {
        cached_tokens: 100,
        cache_write_tokens: 300,
        cache_write_tokens_details: {
          ttl_30m_tokens: 100,
          ttl_12h_tokens: 200,
          metadata: { region: "us" },
          label: "extended",
        },
        cache_hit: true,
        tier: "priority",
        ratio: 0.75,
        negative: -5,
        segments: [1, 2, 3],
        deep_nested: { level1: { level2: 42 } },
      },
      output_tokens_details: {
        reasoning_tokens: 10,
        mode: "high",
        nested: { deep: { count: 3 } },
      },
    });

    expect(parsed).toEqual({
      input: 600,
      input_cached_tokens: 100,
      input_cache_write_30m_tokens: 100,
      input_cache_write_12h_tokens: 200,
      output: 40,
      output_reasoning_tokens: 10,
      total: 1050,
    });
  });
});

describe("OpenAI-style usage with ingested costs", () => {
  it("preserves input, output and total costs", () => {
    expect(
      usage.parse({
        promptTokens: 10,
        completionTokens: 5,
        totalTokens: 15,
        inputCost: 0.1,
        outputCost: 0.2,
        totalCost: 0.3,
      }),
    ).toMatchObject({ inputCost: 0.1, outputCost: 0.2, totalCost: 0.3 });
  });

  it("preserves legitimate zero counts and costs over fallbacks", () => {
    expect(
      usage.parse({
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        input: 10,
        output: 5,
        total: 15,
        inputCost: 0,
        outputCost: 0,
        totalCost: 0,
      }),
    ).toMatchObject({
      input: 0,
      output: 0,
      total: 0,
      inputCost: 0,
      outputCost: 0,
      totalCost: 0,
    });
  });
});
