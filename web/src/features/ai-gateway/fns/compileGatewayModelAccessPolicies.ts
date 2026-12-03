import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";

export type GatewayModelAccessPolicyMatcherInput =
  | readonly string[]
  | {
      allowedModels: readonly string[];
      onlyPricedModels: boolean;
    };

type CompiledPolicy = {
  exactIncludes: Set<string>;
  globIncludes: string[];
  exactExcludes: Set<string>;
  globExcludes: string[];
  onlyPricedModels: boolean;
};

/**
 * Compiles an organization caller's matched model access policies into a fast
 * slug predicate. Null allows every model; empty (`[]`) or exclude-only
 * policies grant nothing. Exact patterns (without `*`) resolve in O(1) via Set.
 * When `options.isPriced` is provided, policies with `onlyPricedModels: true`
 * only match priced models.
 */
export function compileGatewayModelAccessPolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
): (modelSlug: string, options?: { isPriced?: boolean }) => boolean {
  if (policies == null) return () => true;

  const compiled = compilePolicies(policies);
  if (compiled.length === 0) return () => false;

  return (modelSlug: string, options?: { isPriced?: boolean }) => {
    const slug = modelSlug.toLowerCase();
    return compiled.some(
      (policy) =>
        (!policy.onlyPricedModels || options?.isPriced !== false) &&
        policyMatchesSlug(policy, slug),
    );
  };
}

function compilePolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[],
): CompiledPolicy[] {
  const compiled: CompiledPolicy[] = [];
  for (const entry of policies) {
    const patterns = "allowedModels" in entry ? entry.allowedModels : entry;
    const onlyPricedModels =
      "allowedModels" in entry ? entry.onlyPricedModels : false;
    const exactIncludes = new Set<string>();
    const globIncludes: string[] = [];
    const exactExcludes = new Set<string>();
    const globExcludes: string[] = [];
    for (const pattern of patterns) {
      const lower = pattern.toLowerCase();
      if (isGatewayModelExcludePattern(lower)) {
        const term = lower.slice(1);
        if (term.length === 0) continue;
        if (term.includes("*")) {
          globExcludes.push(term);
        } else {
          exactExcludes.add(term);
        }
      } else if (lower.length > 0) {
        if (lower.includes("*")) {
          globIncludes.push(lower);
        } else {
          exactIncludes.add(lower);
        }
      }
    }
    if (exactIncludes.size > 0 || globIncludes.length > 0) {
      compiled.push({
        exactIncludes,
        globIncludes,
        exactExcludes,
        globExcludes,
        onlyPricedModels,
      });
    }
  }
  return compiled;
}

function policyMatchesSlug(policy: CompiledPolicy, lowerSlug: string) {
  const isIncluded =
    policy.exactIncludes.has(lowerSlug) ||
    policy.globIncludes.some((pattern) => matchesGlob(pattern, lowerSlug));
  if (!isIncluded) return false;
  return (
    !policy.exactExcludes.has(lowerSlug) &&
    !policy.globExcludes.some((pattern) => matchesGlob(pattern, lowerSlug))
  );
}

function matchesGlob(pattern: string, value: string) {
  const parts = pattern.split("*");
  if (parts.length === 1) return pattern === value;
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (
    value.length < first.length + last.length ||
    !value.startsWith(first) ||
    !value.endsWith(last)
  ) {
    return false;
  }
  let position = first.length;
  const end = value.length - last.length;
  for (const part of parts.slice(1, -1)) {
    const index = value.indexOf(part, position);
    if (index === -1 || index + part.length > end) return false;
    position = index + part.length;
  }
  return true;
}
