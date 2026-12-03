import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import type { GatewayModelAccessPolicyMatcherInput } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { matchesGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/matchesGatewayModelAccessPolicies";
import { matchesGatewayModelPatterns } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";

/**
 * Whether a connection's allowlist enables a model. With `key`, the caller's
 * matched model access policies and the key's own narrowing patterns must also
 * allow the model's `connection:model` slug.
 */
export function isGatewayModelAllowed(
  allowedModels: Set<string> | readonly string[] | null,
  model: string,
  key?: {
    connectionName: string;
    allowedModels: readonly string[] | null;
    policyPatterns?:
      | readonly GatewayModelAccessPolicyMatcherInput[]
      | null
      | undefined;
    isPriced?: boolean;
  },
) {
  const isEnabled =
    allowedModels === null ||
    (allowedModels instanceof Set
      ? allowedModels.has(model)
      : allowedModels.includes(model));
  if (!isEnabled) return false;
  if (key === undefined) return true;
  const slug = formatGatewayModelSlug(key.connectionName, model);
  return (
    matchesGatewayModelAccessPolicies(key.policyPatterns ?? null, slug, {
      isPriced: key.isPriced,
    }) && matchesGatewayModelPatterns(key.allowedModels, slug)
  );
}
