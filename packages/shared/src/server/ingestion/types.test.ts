import { beforeEach, describe, it, expect, vi } from "vitest";

const recordIncrementMock = vi.hoisted(() => vi.fn());
vi.mock("../instrumentation", () => ({
  recordIncrement: (...args: unknown[]) => recordIncrementMock(...args),
}));

import { UsageDetails } from "./types";

describe("OpenAI usage schemas with nested cache_write_tokens_details", () => {
  beforeEach(() => {
    recordIncrementMock.mockClear();
  });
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

  it("emits unnormalized_provider_keys only when OpenAI-shaped payloads fall back to RawUsageDetails", () => {
    // Normal OpenAI Responses payload -> normalized, no metric.
    UsageDetails.parse({
      input_tokens: 100,
      output_tokens: 20,
      total_tokens: 120,
    });
    // Native Anthropic Messages payload (no total_tokens) -> expected RawUsageDetails, no metric.
    UsageDetails.parse({
      input_tokens: 100,
      output_tokens: 20,
      cache_read_input_tokens: 50,
    });
    // Custom usage keys -> no metric.
    UsageDetails.parse({ input: 100, output: 20, total: 120 });
    expect(recordIncrementMock).not.toHaveBeenCalled();

    // OpenAI Responses payload rejected by schema -> falls back to RawUsageDetails and emits metric.
    UsageDetails.parse({
      input_tokens: 100,
      output_tokens: 20,
      total_tokens: 120,
      input_tokens_details: "unexpected-shape",
    });
    expect(recordIncrementMock).toHaveBeenCalledWith(
      "langfuse.ingestion.usage_details.unnormalized_provider_keys",
      1,
      { format: "openai_responses" },
    );

    recordIncrementMock.mockClear();

    // OpenAI Chat Completions payload rejected by schema -> emits openai_completions metric.
    UsageDetails.parse({
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      prompt_tokens_details: "unexpected-shape",
    });
    expect(recordIncrementMock).toHaveBeenCalledWith(
      "langfuse.ingestion.usage_details.unnormalized_provider_keys",
      1,
      { format: "openai_completions" },
    );
  });
});
