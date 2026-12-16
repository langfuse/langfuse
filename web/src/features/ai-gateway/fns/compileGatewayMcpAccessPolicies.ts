import { canGatewayPatternsMatchServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/canGatewayPatternsMatchServer";
import {
  compileGatewayPatternLists,
  type CompiledGatewayPatternLists,
} from "@/src/features/ai-gateway/fns/gatewayPatterns/compileGatewayPatternLists";
import { compiledGatewayPatternListsMatchSlug } from "@/src/features/ai-gateway/fns/gatewayPatterns/compiledGatewayPatternListsMatchSlug";
import { rawGatewayPatternsMatchSlug } from "@/src/features/ai-gateway/fns/gatewayPatterns/rawGatewayPatternsMatchSlug";
import type { GatewayEffectiveMcpAccessPolicy } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";

type GatewayMcpAccessPolicyVerdict =
  | "allowed"
  | "denied"
  | "requires_read_only";

export type GatewayMcpAccessPolicyMatcher = {
  /** Whether `toolSlug` (`server:tool`) is allowed; `readOnlyOnly` policies require `options.isReadOnly === true`. */
  matches: (toolSlug: string, options?: { isReadOnly?: boolean }) => boolean;
  /** Classifies `toolSlug` as unconditionally allowed, denied, or allowed only when annotated read-only. */
  evaluate: (toolSlug: string) => GatewayMcpAccessPolicyVerdict;
  /** Whether at least one policy can allow any tool on `serverName`. */
  canMatchServer: (serverName: string) => boolean;
};

type CompiledMcpPolicy = {
  lists: CompiledGatewayPatternLists;
  readOnlyOnly: boolean;
};

const DENY_ALL_MATCHER: GatewayMcpAccessPolicyMatcher = {
  matches: () => false,
  evaluate: () => "denied",
  canMatchServer: () => false,
};

/**
 * Compiles a caller's active `MCP_ACCESS` policies into a reusable matcher.
 * Empty (`[]`) or exclude-only policies grant nothing.
 */
export function compileGatewayMcpAccessPolicies(
  policies: readonly GatewayEffectiveMcpAccessPolicy[],
): GatewayMcpAccessPolicyMatcher {
  if (policies.length === 0) return DENY_ALL_MATCHER;

  let calls = 0;
  let compiled: CompiledMcpPolicy[] | null = null;

  const ensureCompiled = () => {
    if (compiled === null) {
      compiled = compilePolicies(policies);
    }
    return compiled;
  };

  const matches = (toolSlug: string, options?: { isReadOnly?: boolean }) => {
    const slug = toolSlug.toLowerCase();
    const isReadOnly = options?.isReadOnly === true;
    calls += 1;
    if (calls === 1) {
      for (const policy of policies) {
        if (policy.readOnlyOnly && !isReadOnly) continue;
        if (rawGatewayPatternsMatchSlug(policy.patterns, slug)) return true;
      }
      return false;
    }
    return ensureCompiled().some(
      (policy) =>
        (!policy.readOnlyOnly || isReadOnly) &&
        compiledGatewayPatternListsMatchSlug(policy.lists, slug),
    );
  };

  const evaluate = (toolSlug: string): GatewayMcpAccessPolicyVerdict => {
    const slug = toolSlug.toLowerCase();
    calls += 1;
    if (calls === 1) {
      let requiresReadOnly = false;
      for (const policy of policies) {
        if (!rawGatewayPatternsMatchSlug(policy.patterns, slug)) continue;
        if (!policy.readOnlyOnly) return "allowed";
        requiresReadOnly = true;
      }
      return requiresReadOnly ? "requires_read_only" : "denied";
    }
    let requiresReadOnly = false;
    for (const policy of ensureCompiled()) {
      if (!compiledGatewayPatternListsMatchSlug(policy.lists, slug)) continue;
      if (!policy.readOnlyOnly) return "allowed";
      requiresReadOnly = true;
    }
    return requiresReadOnly ? "requires_read_only" : "denied";
  };

  const canMatchServer = (serverName: string) =>
    policies.some((policy) =>
      canGatewayPatternsMatchServer(policy.patterns, serverName),
    );

  return { matches, evaluate, canMatchServer };
}

function compilePolicies(
  policies: readonly GatewayEffectiveMcpAccessPolicy[],
): CompiledMcpPolicy[] {
  const result: CompiledMcpPolicy[] = [];
  for (const policy of policies) {
    const lists = compileGatewayPatternLists(policy.patterns);
    if (lists !== null) {
      result.push({ lists, readOnlyOnly: policy.readOnlyOnly });
    }
  }
  return result;
}
