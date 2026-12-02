import preview from "@/.storybook/preview";
import { ModelPriceTooltip } from "./ModelPriceTooltip";

const meta = preview.meta({ component: ModelPriceTooltip });

export const StandardWithCache = meta.story({
  args: {
    prices: {
      input: 0.000002,
      output: 0.000008,
      input_cache_read: 0.0000005,
      input_cache_creation: 0.000002,
    },
  },
});

export const WithTtlCacheAndReasoning = meta.story({
  args: {
    prices: {
      input: 0.000003,
      output: 0.000015,
      input_cache_read: 0.0000003,
      input_cache_creation_5m: 0.00000375,
      input_cache_creation_1h: 0.000006,
      output_reasoning: 0.000015,
    },
  },
});

export const TotalOnly = meta.story({
  args: {
    prices: {
      total: 0.00000002,
    },
  },
});
