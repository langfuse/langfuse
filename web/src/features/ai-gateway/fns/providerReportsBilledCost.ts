import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

// Mirrors the gateway's `reports_billed_cost`.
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
