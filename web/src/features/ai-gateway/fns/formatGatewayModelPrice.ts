import Decimal from "decimal.js";

const PER_MILLION = 1_000_000;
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
    return `${formatPerMillion(inputPrice)} / ${formatPerMillion(outputPrice)}`;
  }
  if (inputPrice !== undefined) {
    return `${formatPerMillion(inputPrice)} / —`;
  }
  if (outputPrice !== undefined) {
    return `— / ${formatPerMillion(outputPrice)}`;
  }
  if (Object.hasOwn(prices, "total") && prices.total !== undefined) {
    return `${formatPerMillion(prices.total)} total`;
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

function formatPerMillion(perUnit: number) {
  const perMillion = new Decimal(perUnit).mul(PER_MILLION);
  if (perMillion.isZero()) return "$0.00";
  const plain = perMillion.toFixed();
  const decimalPart = plain.split(".")[1] ?? "";
  if (decimalPart.length <= 2) return `$${perMillion.toFixed(2)}`;
  const trimmed = plain.replace(/0+$/, "");
  const trimmedDecimalPart = trimmed.split(".")[1] ?? "";
  return `$${trimmedDecimalPart.length < 2 ? perMillion.toFixed(2) : trimmed}`;
}
