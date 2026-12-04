import { GATEWAY_REASONING_LEVELS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";
import type {
  GatewayPolicyRequestOptions,
  GatewayReasoningLevel,
} from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";

export type GatewayModelAccessPolicyMatcherInput =
  | readonly string[]
  | {
      allowedModels: readonly string[];
      onlyPricedModels: boolean;
      allowFastMode?: boolean;
      maxReasoningLevel?: GatewayReasoningLevel | null;
    };

type GatewayModelAccessPolicyVerdict = "allowed" | "denied" | "needs_price";

export type GatewayModelAccessPolicyMatcher = {
  /** Whether `modelSlug` is allowed; `onlyPricedModels` policies require `options.isPriced !== false`. */
  matches: (modelSlug: string, options?: { isPriced?: boolean }) => boolean;
  /** Classifies `modelSlug` as allowed, denied, or needing a price lookup (`needs_price`). */
  evaluate: (modelSlug: string) => GatewayModelAccessPolicyVerdict;
  /** Merges fast-mode and reasoning caps across policies matching `modelSlug`. */
  resolveRequestOptions: (modelSlug: string) => GatewayPolicyRequestOptions;
};

type CompiledPolicy = {
  exactIncludes: Set<string>;
  globIncludes: string[];
  exactExcludes: Set<string>;
  globExcludes: string[];
  onlyPricedModels: boolean;
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
};

const UNRESTRICTED_REQUEST_OPTIONS: GatewayPolicyRequestOptions = {
  allowFastMode: true,
  maxReasoningLevel: null,
};

const REASONING_LEVEL_RANK = Object.fromEntries(
  GATEWAY_REASONING_LEVELS.map((level, index) => [level, index]),
) as Record<GatewayReasoningLevel, number>;

const ALLOW_ALL_MATCHER: GatewayModelAccessPolicyMatcher = {
  matches: () => true,
  evaluate: () => "allowed",
  resolveRequestOptions: () => UNRESTRICTED_REQUEST_OPTIONS,
};

const DENY_ALL_MATCHER: GatewayModelAccessPolicyMatcher = {
  matches: () => false,
  evaluate: () => "denied",
  resolveRequestOptions: () => UNRESTRICTED_REQUEST_OPTIONS,
};

/**
 * Compiles an organization caller's matched model access policies into a
 * reusable matcher/evaluator. Null allows every model; empty (`[]`) or
 * exclude-only policies grant nothing.
 *
 * The first lookup runs a zero-allocation direct scan (fast for single-slug
 * `/resolve` requests); subsequent lookups lazily compile exact patterns into
 * Sets for O(1) multi-model filtering (`/v1/models`, UI tables).
 */
export function compileGatewayModelAccessPolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[] | null | undefined,
): GatewayModelAccessPolicyMatcher {
  if (policies == null) return ALLOW_ALL_MATCHER;
  if (policies.length === 0) return DENY_ALL_MATCHER;

  let calls = 0;
  let compiled: CompiledPolicy[] | null = null;

  const ensureCompiled = () => {
    if (compiled === null) {
      compiled = compilePolicies(policies);
    }
    return compiled;
  };

  const matches = (modelSlug: string, options?: { isPriced?: boolean }) => {
    const slug = modelSlug.toLowerCase();
    const allowPricedOnly = options?.isPriced !== false;
    calls += 1;
    if (calls === 1) {
      for (const entry of policies) {
        const onlyPriced =
          "allowedModels" in entry ? entry.onlyPricedModels : false;
        if (onlyPriced && !allowPricedOnly) continue;
        const patterns = "allowedModels" in entry ? entry.allowedModels : entry;
        if (rawPatternsMatchSlug(patterns, slug)) return true;
      }
      return false;
    }
    const list = ensureCompiled();
    return list.some(
      (policy) =>
        (!policy.onlyPricedModels || allowPricedOnly) &&
        policyMatchesSlug(policy, slug),
    );
  };

  const evaluate = (modelSlug: string): GatewayModelAccessPolicyVerdict => {
    const slug = modelSlug.toLowerCase();
    calls += 1;
    if (calls === 1) {
      let needsPrice = false;
      for (const entry of policies) {
        const patterns = "allowedModels" in entry ? entry.allowedModels : entry;
        if (!rawPatternsMatchSlug(patterns, slug)) continue;
        const onlyPriced =
          "allowedModels" in entry ? entry.onlyPricedModels : false;
        if (!onlyPriced) return "allowed";
        needsPrice = true;
      }
      return needsPrice ? "needs_price" : "denied";
    }
    const list = ensureCompiled();
    let needsPrice = false;
    for (const policy of list) {
      if (!policyMatchesSlug(policy, slug)) continue;
      if (!policy.onlyPricedModels) return "allowed";
      needsPrice = true;
    }
    return needsPrice ? "needs_price" : "denied";
  };

  const resolveRequestOptions = (
    modelSlug: string,
  ): GatewayPolicyRequestOptions => {
    const slug = modelSlug.toLowerCase();
    calls += 1;
    let matched = false;
    let allowFastMode = false;
    let maxReasoningRank = -1;
    let maxReasoningLevel: GatewayReasoningLevel | null = null;

    const merge = (
      policyAllowFastMode: boolean,
      policyMaxReasoningLevel: GatewayReasoningLevel | null,
    ) => {
      matched = true;
      if (policyAllowFastMode) allowFastMode = true;
      if (policyMaxReasoningLevel !== null) {
        const rank = REASONING_LEVEL_RANK[policyMaxReasoningLevel];
        if (rank > maxReasoningRank) {
          maxReasoningRank = rank;
          maxReasoningLevel = policyMaxReasoningLevel;
        }
      }
    };

    if (calls === 1) {
      for (const entry of policies) {
        const patterns = "allowedModels" in entry ? entry.allowedModels : entry;
        if (!rawPatternsMatchSlug(patterns, slug)) continue;
        merge(
          "allowedModels" in entry ? (entry.allowFastMode ?? true) : true,
          "allowedModels" in entry ? (entry.maxReasoningLevel ?? null) : null,
        );
      }
    } else {
      for (const policy of ensureCompiled()) {
        if (!policyMatchesSlug(policy, slug)) continue;
        merge(policy.allowFastMode, policy.maxReasoningLevel);
      }
    }

    return matched
      ? { allowFastMode, maxReasoningLevel }
      : UNRESTRICTED_REQUEST_OPTIONS;
  };

  return { matches, evaluate, resolveRequestOptions };
}

function rawPatternsMatchSlug(
  patterns: readonly string[],
  lowerSlug: string,
): boolean {
  let included = false;
  for (const pattern of patterns) {
    if (pattern.length === 0) continue;
    const lower = pattern.toLowerCase();
    if (isGatewayModelExcludePattern(lower)) {
      const term = lower.slice(1);
      if (term.length > 0 && matchesGatewayGlob(term, lowerSlug)) {
        return false;
      }
    } else if (!included && matchesGatewayGlob(lower, lowerSlug)) {
      included = true;
    }
  }
  return included;
}

function compilePolicies(
  policies: readonly GatewayModelAccessPolicyMatcherInput[],
): CompiledPolicy[] {
  const compiled: CompiledPolicy[] = [];
  for (const entry of policies) {
    const patterns = "allowedModels" in entry ? entry.allowedModels : entry;
    const onlyPricedModels =
      "allowedModels" in entry ? entry.onlyPricedModels : false;
    const allowFastMode =
      "allowedModels" in entry ? (entry.allowFastMode ?? true) : true;
    const maxReasoningLevel =
      "allowedModels" in entry ? (entry.maxReasoningLevel ?? null) : null;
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
        allowFastMode,
        maxReasoningLevel,
      });
    }
  }
  return compiled;
}

function policyMatchesSlug(policy: CompiledPolicy, lowerSlug: string) {
  const isIncluded =
    policy.exactIncludes.has(lowerSlug) ||
    policy.globIncludes.some((pattern) =>
      matchesGatewayGlob(pattern, lowerSlug),
    );
  if (!isIncluded) return false;
  return (
    !policy.exactExcludes.has(lowerSlug) &&
    !policy.globExcludes.some((pattern) =>
      matchesGatewayGlob(pattern, lowerSlug),
    )
  );
}
