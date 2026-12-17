import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";

/** A sentence describing what a pattern does, e.g. "Exclude all models from the openai connection". */
export function describeGatewayModelPattern(pattern: string) {
  return describeGatewayPattern(pattern, {
    itemPlural: "models",
    sourceSingular: "connection",
    supportVirtualModels: true,
  });
}
