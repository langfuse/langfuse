import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import type {
  GatewayCachedRateLimitPolicy,
  GatewayRateLimitModelScope,
  GatewayResolvedRateLimit,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { assertUnreachable } from "@/src/utils/types";

export type ResolveGatewayRateLimitsParams = {
  policies: readonly GatewayCachedRateLimitPolicy[];
  policySlug: string;
  apiKeyId: string;
  userId: string | null;
  userGroupIds: readonly string[];
  connectionId: string;
  providerModel: string;
  virtualModelId: string | null;
};

/**
 * Filters cached rate-limit rules to those matching the requested model slug
 * and expands each rule's limits into the concrete Redis counter spec(s) the
 * gateway must enforce. Every matching rule and limit entry applies.
 */
export function resolveGatewayRateLimits(
  params: ResolveGatewayRateLimitsParams,
): GatewayResolvedRateLimit[] {
  const result: GatewayResolvedRateLimit[] = [];

  for (const policy of params.policies) {
    if (
      policy.modelPatterns.length > 0 &&
      !matchesGatewayPatterns(policy.modelPatterns, params.policySlug)
    ) {
      continue;
    }

    const modelSegment = toModelKeySegment(policy.modelScope, {
      connectionId: params.connectionId,
      providerModel: params.providerModel,
      virtualModelId: params.virtualModelId,
    });
    const callerSegments = toCallerKeySegments(policy, {
      apiKeyId: params.apiKeyId,
      userId: params.userId,
      userGroupIds: params.userGroupIds,
    });

    for (const callerSegment of callerSegments) {
      for (const entry of policy.limits) {
        result.push({
          key: `${policy.id}:${callerSegment}:${modelSegment}:${entry.metric}:${entry.window}`,
          policy_id: policy.id,
          name: policy.name,
          metric: entry.metric,
          window: entry.window,
          limit: entry.value,
        });
      }
    }
  }

  return result;
}

function toModelKeySegment(
  modelScope: GatewayRateLimitModelScope,
  target: {
    connectionId: string;
    providerModel: string;
    virtualModelId: string | null;
  },
): string {
  switch (modelScope) {
    case "per_model":
      return target.virtualModelId !== null
        ? `vm:${target.virtualModelId}`
        : `model:${target.connectionId}:${target.providerModel.toLowerCase()}`;
    case "per_connection":
      // Virtual models route across weighted and fallback connections after
      // admission, so count them per virtual model rather than mischarging the
      // primary step's first target.
      return target.virtualModelId !== null
        ? `vm:${target.virtualModelId}`
        : `conn:${target.connectionId}`;
    case "shared":
      return "all";
    default:
      return assertUnreachable(modelScope);
  }
}

function toCallerKeySegments(
  policy: Pick<GatewayCachedRateLimitPolicy, "callerScope" | "matchedGroupIds">,
  caller: {
    apiKeyId: string;
    userId: string | null;
    userGroupIds: readonly string[];
  },
): string[] {
  switch (policy.callerScope) {
    case "per_api_key":
      return [`key:${caller.apiKeyId}`];
    case "per_user":
      // Service-account keys have no userId; count each key separately so they
      // cannot bypass an org-wide per-user rule or starve one another.
      return [
        caller.userId !== null
          ? `user:${caller.userId}`
          : `key:${caller.apiKeyId}`,
      ];
    case "per_group": {
      const groupIds =
        policy.matchedGroupIds.length > 0
          ? policy.matchedGroupIds
          : [...new Set(caller.userGroupIds)].sort();
      if (groupIds.length > 0) {
        return groupIds.map((groupId) => `group:${groupId}`);
      }
      // Callers without group memberships on an Everyone/User/Key rule fall
      // back to their own caller counter so the rule still enforces.
      return [
        caller.userId !== null
          ? `user:${caller.userId}`
          : `key:${caller.apiKeyId}`,
      ];
    }
    case "shared":
      return ["shared"];
    default:
      return assertUnreachable(policy.callerScope);
  }
}
