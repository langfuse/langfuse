import type { GatewayModelPrices } from "@/src/features/ai-gateway/types/gatewayModelPrice";

/** Returns the matched price for `modelId`, ignoring inherited object properties like `constructor` or `toString`. */
export function getGatewayModelPrice(
  modelPrices: GatewayModelPrices,
  modelId: string,
) {
  return Object.hasOwn(modelPrices, modelId) ? modelPrices[modelId] : undefined;
}
