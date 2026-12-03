import type { GatewayModelAccessPolicyMatcherInput } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import {
  compileGatewayModelAccessPolicyEvaluator,
  type GatewayModelAccessPolicyVerdict,
} from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicyEvaluator";

/**
 * Classifies whether a caller's matched policies allow `modelSlug` directly,
 * deny it outright, or allow it only when the model has a price. Avoids price
 * lookups whenever an unpriced-allowing policy matches or no policy matches.
 */
export function evaluateGatewayModelAccessPolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
  modelSlug: string,
): GatewayModelAccessPolicyVerdict {
  return compileGatewayModelAccessPolicyEvaluator(policies)(modelSlug);
}
