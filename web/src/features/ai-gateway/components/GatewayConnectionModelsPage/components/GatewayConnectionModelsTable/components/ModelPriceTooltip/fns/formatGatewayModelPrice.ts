import { formatGatewayPricePerMillion } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/ModelPriceTooltip/fns/formatGatewayPricePerMillion";

const INPUT_PRICE_KEYS = [
  "input",
  "input_tokens",
  "input_text",
  "prompt_token_count",
  "promptTokenCount",
] as const;
const OUTPUT_PRICE_KEYS = [
  "output",
  "output_tokens",
  "output_text",
  "candidates_token_count",
  "candidatesTokenCount",
] as const;

/** Formats a matched model's default-tier prices for the `Price per 1M in / out` column. */
export function formatGatewayModelPrice(prices: Record<string, number>) {
  const inputPrice = findFirstPrice(prices, INPUT_PRICE_KEYS);
  const outputPrice = findFirstPrice(prices, OUTPUT_PRICE_KEYS);

  if (inputPrice !== undefined && outputPrice !== undefined) {
    return `${formatGatewayPricePerMillion(inputPrice)} / ${formatGatewayPricePerMillion(outputPrice)}`;
  }
  if (inputPrice !== undefined) {
    return `${formatGatewayPricePerMillion(inputPrice)} / —`;
  }
  if (outputPrice !== undefined) {
    return `— / ${formatGatewayPricePerMillion(outputPrice)}`;
  }
  if (Object.hasOwn(prices, "total") && prices.total !== undefined) {
    return `${formatGatewayPricePerMillion(prices.total)} total`;
  }
  return "Custom";
}

function findFirstPrice(
  prices: Record<string, number>,
  keys: readonly string[],
) {
  for (const key of keys) {
    if (Object.hasOwn(prices, key) && prices[key] !== undefined) {
      return prices[key];
    }
  }
  return undefined;
}
