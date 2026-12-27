import { validate as validateRegexRules } from "@langfuse/ai-gateway-guardrail-rules";
import { InvalidRequestError, type PricingTierInput } from "@langfuse/shared";

// Matches the AI gateway's per-rule compiled NFA limit (128 KiB).
const PRICING_TIER_MAX_REGEX_BYTES = 128 * 1024;

/**
 * Validates every `usageDetailPattern` across a model's pricing tiers using the
 * AI gateway's Rust WASM regex compiler (syntax, linear-time compatibility, and
 * compiled NFA size). Invoked on server write paths only so existing stored
 * rows remain readable.
 */
export function assertValidPricingTierPatterns(
  pricingTiers:
    | readonly Pick<PricingTierInput, "name" | "conditions">[]
    | null
    | undefined,
): void {
  if (!pricingTiers || pricingTiers.length === 0) return;

  for (const tier of pricingTiers) {
    for (const condition of tier.conditions) {
      if (!("usageDetailPattern" in condition)) continue;

      const report = validateRegexRules(
        [condition.usageDetailPattern],
        PRICING_TIER_MAX_REGEX_BYTES,
      );
      if (report.ok) continue;

      const error = report.rules[0]?.error ?? report.set_error;
      throw new InvalidRequestError(
        `Invalid regex pattern in tier "${tier.name}": ${
          error?.message ?? "Pattern exceeds compiled regex limits."
        }`,
      );
    }
  }
}
