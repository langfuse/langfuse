import {
  compileGatewayModelAccessPolicies,
  type GatewayModelAccessPolicyMatcherInput,
} from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";

export type GatewayModelAccessPolicyVerdict =
  | "allowed"
  | "denied"
  | "needs_price";

/**
 * Compiles a reusable verdict evaluator across many model slugs (e.g. listing
 * `/v1/models`) so policies are compiled once instead of per model.
 */
export function compileGatewayModelAccessPolicyEvaluator(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
): (modelSlug: string) => GatewayModelAccessPolicyVerdict {
  if (policies == null) return () => "allowed";
  const matcher = compileGatewayModelAccessPolicies(policies);
  return (modelSlug: string) => {
    if (matcher(modelSlug, { isPriced: false })) return "allowed";
    if (matcher(modelSlug, { isPriced: true })) return "needs_price";
    return "denied";
  };
}
