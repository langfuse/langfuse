import {
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
  GATEWAY_REASONING_LEVELS,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import {
  compileGatewayPatternLists,
  type CompiledGatewayPatternLists,
} from "@/src/features/ai-gateway/fns/gatewayPatterns/compileGatewayPatternLists";
import { compiledGatewayPatternListsMatchSlug } from "@/src/features/ai-gateway/fns/gatewayPatterns/compiledGatewayPatternListsMatchSlug";
import { rawGatewayPatternsMatchSlug } from "@/src/features/ai-gateway/fns/gatewayPatterns/rawGatewayPatternsMatchSlug";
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
  resolveRequestOptions: (
    modelSlug: string,
    options?: { isPriced?: boolean },
  ) => GatewayPolicyRequestOptions;
};

type CompiledPolicy = {
  lists: CompiledGatewayPatternLists;
  onlyPricedModels: boolean;
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
};

const REASONING_LEVEL_RANK = Object.fromEntries(
  GATEWAY_REASONING_LEVELS.map((level, index) => [level, index]),
) as Record<GatewayReasoningLevel, number>;

const ALLOW_ALL_MATCHER: GatewayModelAccessPolicyMatcher = {
  matches: () => true,
  evaluate: () => "allowed",
  resolveRequestOptions: () =>
    GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
};

const DENY_ALL_MATCHER: GatewayModelAccessPolicyMatcher = {
  matches: () => false,
  evaluate: () => "denied",
  resolveRequestOptions: () =>
    GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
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
        if (rawGatewayPatternsMatchSlug(patterns, slug)) return true;
      }
      return false;
    }
    const list = ensureCompiled();
    return list.some(
      (policy) =>
        (!policy.onlyPricedModels || allowPricedOnly) &&
        compiledGatewayPatternListsMatchSlug(policy.lists, slug),
    );
  };

  const evaluate = (modelSlug: string): GatewayModelAccessPolicyVerdict => {
    const slug = modelSlug.toLowerCase();
    calls += 1;
    if (calls === 1) {
      let needsPrice = false;
      for (const entry of policies) {
        const patterns = "allowedModels" in entry ? entry.allowedModels : entry;
        if (!rawGatewayPatternsMatchSlug(patterns, slug)) continue;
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
      if (!compiledGatewayPatternListsMatchSlug(policy.lists, slug)) continue;
      if (!policy.onlyPricedModels) return "allowed";
      needsPrice = true;
    }
    return needsPrice ? "needs_price" : "denied";
  };

  const resolveRequestOptions = (
    modelSlug: string,
    options?: { isPriced?: boolean },
  ): GatewayPolicyRequestOptions => {
    const slug = modelSlug.toLowerCase();
    const allowPricedOnly = options?.isPriced !== false;
    const matching = ensureCompiled().filter(
      (policy) =>
        (!policy.onlyPricedModels || allowPricedOnly) &&
        compiledGatewayPatternListsMatchSlug(policy.lists, slug),
    );
    if (matching.length === 0) {
      return GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS;
    }

    return {
      allowFastMode: matching.some((policy) => policy.allowFastMode),
      maxReasoningLevel: maxReasoningLevelOf(matching),
    };
  };

  return { matches, evaluate, resolveRequestOptions };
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
    const lists = compileGatewayPatternLists(patterns);
    if (lists !== null) {
      compiled.push({
        lists,
        onlyPricedModels,
        allowFastMode,
        maxReasoningLevel,
      });
    }
  }
  return compiled;
}

function maxReasoningLevelOf(
  policies: readonly { maxReasoningLevel: GatewayReasoningLevel | null }[],
): GatewayReasoningLevel | null {
  let highest: GatewayReasoningLevel = GATEWAY_REASONING_LEVELS[0];
  for (const policy of policies) {
    if (policy.maxReasoningLevel === null) return null;
    if (
      REASONING_LEVEL_RANK[policy.maxReasoningLevel] >
      REASONING_LEVEL_RANK[highest]
    ) {
      highest = policy.maxReasoningLevel;
    }
  }
  return highest;
}
