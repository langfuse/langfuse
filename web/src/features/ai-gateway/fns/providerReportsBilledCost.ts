import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

// Mirrors `reports_billed_cost` in `ai-gateway/src/providers/usage/mod.rs`.
const BILLED_COST_PROVIDERS = new Set<GatewayProvider>([
  "OPENROUTER",
  "VERCEL",
  "XAI",
]);

/**
 * Whether the provider returns billed USD cost in inference responses, so
 * Langfuse tracks cost and enforces budgets without catalog prices.
 */
export function providerReportsBilledCost(provider: GatewayProvider): boolean {
  return BILLED_COST_PROVIDERS.has(provider);
}
