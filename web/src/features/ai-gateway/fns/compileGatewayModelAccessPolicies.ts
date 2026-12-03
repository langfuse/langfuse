import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";

export type GatewayModelAccessPolicyMatcherInput =
  | readonly string[]
  | {
      allowedModels: readonly string[];
      onlyPricedModels: boolean;
    };

type GatewayModelAccessPolicyVerdict = "allowed" | "denied" | "needs_price";

type GatewayModelAccessPolicyMatcher = {
  /** Whether `modelSlug` is allowed; `onlyPricedModels` policies require `options.isPriced !== false`. */
  matches: (modelSlug: string, options?: { isPriced?: boolean }) => boolean;
  /** Classifies `modelSlug` as allowed, denied, or needing a price lookup (`needs_price`). */
  evaluate: (modelSlug: string) => GatewayModelAccessPolicyVerdict;
};

type CompiledPolicy = {
  exactIncludes: Set<string>;
  globIncludes: string[];
  exactExcludes: Set<string>;
  globExcludes: string[];
  onlyPricedModels: boolean;
};

const ALLOW_ALL_MATCHER: GatewayModelAccessPolicyMatcher = {
  matches: () => true,
  evaluate: () => "allowed",
};

const DENY_ALL_MATCHER: GatewayModelAccessPolicyMatcher = {
  matches: () => false,
  evaluate: () => "denied",
};

/**
 * Compiles an organization caller's matched model access policies into a
 * reusable matcher/evaluator. Null allows every model; empty (`[]`) or
 * exclude-only policies grant nothing. Exact patterns (without `*`) resolve in
 * O(1) via Set.
 */
export function compileGatewayModelAccessPolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
): GatewayModelAccessPolicyMatcher {
  if (policies == null) return ALLOW_ALL_MATCHER;

  const compiled = compilePolicies(policies);
  if (compiled.length === 0) return DENY_ALL_MATCHER;

  const matches = (modelSlug: string, options?: { isPriced?: boolean }) => {
    const slug = modelSlug.toLowerCase();
    return compiled.some(
      (policy) =>
        (!policy.onlyPricedModels || options?.isPriced !== false) &&
        policyMatchesSlug(policy, slug),
    );
  };

  const evaluate = (modelSlug: string): GatewayModelAccessPolicyVerdict => {
    const slug = modelSlug.toLowerCase();
    let needsPrice = false;
    for (const policy of compiled) {
      if (!policyMatchesSlug(policy, slug)) continue;
      if (!policy.onlyPricedModels) return "allowed";
      needsPrice = true;
    }
    return needsPrice ? "needs_price" : "denied";
  };

  return { matches, evaluate };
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
