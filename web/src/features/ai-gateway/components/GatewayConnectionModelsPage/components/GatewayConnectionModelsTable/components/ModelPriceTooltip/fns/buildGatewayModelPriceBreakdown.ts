import { formatGatewayPricePerMillion } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/ModelPriceTooltip/fns/formatGatewayPricePerMillion";

type PriceGroup = {
  label: string;
  keys: readonly string[];
};

const PRICE_GROUPS: readonly PriceGroup[] = [
  {
    label: "Input",
    keys: [
      "input",
      "input_tokens",
      "input_text",
      "input_text_tokens",
      "input_modality_1",
      "prompt_token_count",
      "promptTokenCount",
    ],
  },
  {
    label: "Output",
    keys: [
      "output",
      "output_tokens",
      "output_text",
      "output_text_tokens",
      "output_modality_1",
      "candidates_token_count",
      "candidatesTokenCount",
    ],
  },
  {
    label: "Cache read",
    keys: [
      "input_cache_read",
      "input_cached_tokens",
      "input_cached_text_tokens",
      "cache_read_input_tokens",
      "cached_content_token_count",
    ],
  },
  {
    label: "Cache write",
    keys: [
      "input_cache_creation",
      "cache_creation_input_tokens",
      "cache_write_tokens",
      "input_cache_write_tokens",
    ],
  },
  {
    label: "Cache write (5m)",
    keys: ["input_cache_creation_5m"],
  },
  {
    label: "Cache write (1h)",
    keys: ["input_cache_creation_1h"],
  },
  {
    label: "Reasoning",
    keys: [
      "output_reasoning",
      "output_reasoning_tokens",
      "reasoning_tokens",
      "thoughts_token_count",
      "thoughtsTokenCount",
    ],
  },
  {
    label: "Audio input",
    keys: ["input_audio", "input_audio_tokens"],
  },
  {
    label: "Audio cache read",
    keys: ["input_cached_audio_tokens"],
  },
  {
    label: "Audio output",
    keys: ["output_audio", "output_audio_tokens"],
  },
  {
    label: "Image input",
    keys: ["input_image"],
  },
  {
    label: "Total",
    keys: ["total"],
  },
];

export type GatewayModelPriceBreakdownRow = {
  key: string;
  label: string;
  formattedPrice: string;
};

/**
 * Turns a model's default-tier usage prices into human-readable rows per 1M
 * units, deduplicating provider alias keys that carry the same price.
 */
export function buildGatewayModelPriceBreakdown(
  prices: Record<string, number>,
): GatewayModelPriceBreakdownRow[] {
  const rows: GatewayModelPriceBreakdownRow[] = [];
  const consumedKeys = new Set<string>();

  for (const group of PRICE_GROUPS) {
    let groupPrice: number | undefined;
    for (const key of group.keys) {
      if (!Object.hasOwn(prices, key)) continue;
      const price = prices[key];
      if (price === undefined) continue;
      if (groupPrice === undefined) {
        groupPrice = price;
        rows.push({
          key: group.label,
          label: group.label,
          formattedPrice: formatGatewayPricePerMillion(price),
        });
        consumedKeys.add(key);
      } else if (price === groupPrice) {
        consumedKeys.add(key);
      }
    }
  }

  const remainingKeys = Object.keys(prices)
    .filter((key) => !consumedKeys.has(key))
    .toSorted();

  for (const key of remainingKeys) {
    const price = prices[key];
    if (price === undefined) continue;
    rows.push({
      key,
      label: key,
      formattedPrice: formatGatewayPricePerMillion(price),
    });
  }

  return rows;
}
