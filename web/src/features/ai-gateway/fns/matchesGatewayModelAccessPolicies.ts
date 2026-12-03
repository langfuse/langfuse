import {
  compileGatewayModelAccessPolicies,
  type GatewayModelAccessPolicyMatcherInput,
} from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";

/**
 * Whether a caller's matched model access policies grant a `connection:model`
 * slug. Null allows every model; `[]` or exclude-only policies grant nothing.
 */
export function matchesGatewayModelAccessPolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
  modelSlug: string,
  options?: { isPriced?: boolean },
) {
  return compileGatewayModelAccessPolicies(policies)(modelSlug, options);
}
