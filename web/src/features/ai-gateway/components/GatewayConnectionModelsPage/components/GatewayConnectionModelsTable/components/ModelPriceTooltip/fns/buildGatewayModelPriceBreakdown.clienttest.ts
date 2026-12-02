import { describe, expect, it } from "vitest";

import { buildGatewayModelPriceBreakdown } from "./buildGatewayModelPriceBreakdown";

describe("buildGatewayModelPriceBreakdown", () => {
  it("groups provider alias keys with identical prices into readable rows", () => {
    expect(
      buildGatewayModelPriceBreakdown({
        input: 0.000002,
        input_tokens: 0.000002,
        output: 0.000008,
        input_cached_tokens: 0.0000005,
        input_cache_read: 0.0000005,
        cache_read_input_tokens: 0.0000005,
        input_cache_creation: 0.000002,
        cache_write_tokens: 0.000002,
        output_reasoning: 0.000008,
        reasoning_tokens: 0.000008,
      }),
    ).toEqual([
      { key: "Input", label: "Input", formattedPrice: "$2.00" },
      { key: "Output", label: "Output", formattedPrice: "$8.00" },
      { key: "Cache read", label: "Cache read", formattedPrice: "$0.50" },
      { key: "Cache write", label: "Cache write", formattedPrice: "$2.00" },
      { key: "Reasoning", label: "Reasoning", formattedPrice: "$8.00" },
    ]);
  });

  it("preserves differing alias prices and custom usage keys", () => {
    expect(
      buildGatewayModelPriceBreakdown({
        input: 0.000003,
        input_tokens: 0.000004,
        input_cache_creation_5m: 0.00000375,
        input_cache_creation_1h: 0.000006,
        custom_search_unit: 0.00001,
      }),
    ).toEqual([
      { key: "Input", label: "Input", formattedPrice: "$3.00" },
      {
        key: "Cache write (5m)",
        label: "Cache write (5m)",
        formattedPrice: "$3.75",
      },
      {
        key: "Cache write (1h)",
        label: "Cache write (1h)",
        formattedPrice: "$6.00",
      },
      {
        key: "custom_search_unit",
        label: "custom_search_unit",
        formattedPrice: "$10.00",
      },
      {
        key: "input_tokens",
        label: "input_tokens",
        formattedPrice: "$4.00",
      },
    ]);
  });
});
