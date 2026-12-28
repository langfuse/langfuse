import Decimal from "decimal.js";

const PER_MILLION = 1_000_000;

/** Formats a per-unit USD price as a per-1M USD string with at least two decimals. */
export function formatGatewayPricePerMillion(perUnit: number) {
  const perMillion = new Decimal(perUnit).mul(PER_MILLION);
  if (perMillion.isZero()) return "$0.00";
  const plain = perMillion.toFixed();
  const decimalPart = plain.split(".")[1] ?? "";
  if (decimalPart.length <= 2) return `$${perMillion.toFixed(2)}`;
  const trimmed = plain.replace(/0+$/, "");
  const trimmedDecimalPart = trimmed.split(".")[1] ?? "";
  return `$${trimmedDecimalPart.length < 2 ? perMillion.toFixed(2) : trimmed}`;
}
