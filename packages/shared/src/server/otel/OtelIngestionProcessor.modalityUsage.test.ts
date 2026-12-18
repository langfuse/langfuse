import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";

import { calculateModelUsageCosts } from "../pricing-tiers/calculateModelUsageCosts";
import { OtelIngestionProcessor } from "./OtelIngestionProcessor";

// Standard prices of gpt-realtime in default-model-prices.json.
const GPT_REALTIME_PRICES = {
  input: 4e-6,
  input_text_tokens: 4e-6,
  input_cached_text_tokens: 4e-7,
  input_audio_tokens: 3.2e-5,
  input_cached_audio_tokens: 4e-7,
  output: 1.6e-5,
  output_text_tokens: 1.6e-5,
  output_audio_tokens: 6.4e-5,
};

function extractUsage(usage: Record<string, number>): Record<string, number> {
  const [event] = new OtelIngestionProcessor({
    projectId: "project-1",
    publicKey: "pk-test",
    sdkName: "",
    sdkVersion: "",
  }).processToEvent([
    {
      scopeSpans: [
        {
          scope: { name: "livekit-agents" },
          spans: [
            {
              traceId: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
              spanId: Buffer.from("0123456789abcdef", "hex"),
              name: "realtime_inference",
              kind: 1,
              startTimeUnixNano: "1752384000000000000",
              endTimeUnixNano: "1752384001000000000",
              attributes: [
                {
                  key: "gen_ai.request.model",
                  value: { stringValue: "gpt-realtime" },
                },
                ...Object.entries(usage).map(([key, value]) => ({
                  key: `gen_ai.usage.${key}`,
                  value: { intValue: String(value) },
                })),
              ],
              status: {},
            },
          ],
        },
      ],
    },
  ]);

  return event.providedUsageDetails as Record<string, number>;
}

function gptRealtimeCost(usageDetails: Record<string, number>) {
  return calculateModelUsageCosts({
    model: {
      model: null,
      pricingTiers: [
        {
          id: "standard",
          name: "Standard",
          isDefault: true,
          priority: 0,
          conditions: [],
          prices: Object.entries(GPT_REALTIME_PRICES).map(
            ([usageType, price]) => ({ usageType, price: new Decimal(price) }),
          ),
        },
      ],
    },
    usageDetails,
  }).total_cost;
}

const sum = (usage: Record<string, number>) =>
  Object.values(usage).reduce((total, value) => total + value, 0);

// What livekit-agents 1.9.4 sets on a `realtime_inference` span for the usage
// example in OpenAI's Realtime cost guide: 175 input tokens (110 text, 65
// audio) and 65 output tokens (35 text, 30 audio).
const LIVEKIT_TURN = {
  input_tokens: 175,
  output_tokens: 65,
  "text.input_tokens": 110,
  "audio.input_tokens": 65,
  "image.input_tokens": 0,
  "text.output_tokens": 35,
  "audio.output_tokens": 30,
  "cache_read.input_tokens": 0,
  input_text_tokens: 110,
  input_audio_tokens: 65,
  input_cached_tokens: 0,
  output_text_tokens: 35,
  output_audio_tokens: 30,
  "text.cache_read.input_tokens": 0,
  "audio.cache_read.input_tokens": 0,
  "image.cache_read.input_tokens": 0,
};

// A later turn of a call: 5,376 of the 6,000 input tokens come from the cache.
const LIVEKIT_CACHED_TURN = {
  input_tokens: 6000,
  output_tokens: 500,
  "text.input_tokens": 1200,
  "audio.input_tokens": 4800,
  "image.input_tokens": 0,
  "text.output_tokens": 100,
  "audio.output_tokens": 400,
  "cache_read.input_tokens": 5376,
  input_text_tokens: 1200,
  input_audio_tokens: 4800,
  input_cached_tokens: 5376,
  output_text_tokens: 100,
  output_audio_tokens: 400,
  "text.cache_read.input_tokens": 1152,
  "audio.cache_read.input_tokens": 4224,
  "image.cache_read.input_tokens": 0,
};

describe("OtelIngestionProcessor modality usage", () => {
  it("counts and prices every token of a LiveKit realtime turn once", () => {
    const usage = extractUsage(LIVEKIT_TURN);

    expect(usage).toEqual({
      input: 0,
      input_text_tokens: 110,
      input_audio_tokens: 65,
      input_cached_tokens: 0,
      output: 0,
      output_text_tokens: 35,
      output_audio_tokens: 30,
    });
    expect(sum(usage)).toBe(240);
    expect(gptRealtimeCost(usage)).toBeCloseTo(0.005, 10);
  });

  it("moves cached tokens out of the modality they belong to", () => {
    const usage = extractUsage(LIVEKIT_CACHED_TURN);

    expect(usage).toEqual({
      input: 0,
      input_text_tokens: 48,
      input_cached_text_tokens: 1152,
      input_audio_tokens: 576,
      input_cached_audio_tokens: 4224,
      input_cached_tokens: 0,
      output: 0,
      output_text_tokens: 100,
      output_audio_tokens: 400,
    });
    expect(sum(usage)).toBe(6500);
    expect(gptRealtimeCost(usage)).toBeCloseTo(0.0479744, 10);
  });

  it("uses the semantic-convention count for a modality without its own usage type", () => {
    // LiveKit reports image input only as gen_ai.usage.image.input_tokens.
    const usage = extractUsage({
      ...LIVEKIT_TURN,
      input_tokens: 475,
      "image.input_tokens": 300,
    });

    expect(usage).toMatchObject({
      input: 0,
      input_text_tokens: 110,
      input_audio_tokens: 65,
      input_image_tokens: 300,
    });
    expect(sum(usage)).toBe(540);
  });

  it("keeps the aggregate when text is the only modality", () => {
    // LiveKit's LLM judge reports the whole prompt as text. Text models have a
    // price for `input`, but none for `input_text_tokens`.
    expect(
      extractUsage({
        input_tokens: 1000,
        output_tokens: 50,
        input_text_tokens: 1000,
        output_text_tokens: 50,
        input_cached_tokens: 200,
      }),
    ).toEqual({ input: 800, input_cached_tokens: 200, output: 50 });
  });
});
