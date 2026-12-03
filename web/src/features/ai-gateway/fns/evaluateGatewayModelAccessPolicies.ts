import {
  compileGatewayModelAccessPolicies,
  type GatewayModelAccessPolicyMatcherInput,
} from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";

export type GatewayModelAccessPolicyVerdict =
  | "allowed"
  | "denied"
  | "needs_price";

/**
 * Classifies whether a caller's matched policies allow `modelSlug` directly,
 * deny it outright, or allow it only when the model has a price. Avoids price
 * lookups whenever an unpriced-allowing policy matches or no policy matches.
 */
export function evaluateGatewayModelAccessPolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
  modelSlug: string,
): GatewayModelAccessPolicyVerdict {
  if (policies == null) return "allowed";
  const matcher = compileGatewayModelAccessPolicies(policies);
  if (matcher(modelSlug, { isPriced: false })) return "allowed";
  if (matcher(modelSlug, { isPriced: true })) return "needs_price";
  return "denied";
}
