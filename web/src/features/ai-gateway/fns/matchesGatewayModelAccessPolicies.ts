import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";

/**
 * Whether a caller's matched model access policies grant a `connection:model`
 * slug. Null allows every connection-enabled model; `[]` or exclude-only
 * policies grant nothing.
 */
export function matchesGatewayModelAccessPolicies(
  policies: readonly (readonly string[])[] | null,
  modelSlug: string,
) {
  return compileGatewayModelAccessPolicies(policies)(modelSlug);
}
