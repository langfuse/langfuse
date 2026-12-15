import { describe, expect, it } from "vitest";

import type { GatewayCachedRateLimitPolicy } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { resolveGatewayRateLimits } from "./resolveGatewayRateLimits";

const baseParams = {
  policySlug: "openai-prod:gpt-4o",
  apiKeyId: "key_1",
  userId: "user_1",
  userGroupIds: ["grp_eng"],
  connectionId: "conn_openai",
  providerModel: "gpt-4o",
  virtualModelId: null,
};

function makePolicy(
  overrides: Partial<GatewayCachedRateLimitPolicy> = {},
): GatewayCachedRateLimitPolicy {
  return {
    id: "rl_1",
    name: "Default per key",
    requestsPerMinute: 120,
    modelPatterns: [],
    callerScope: "per_api_key",
    modelScope: "per_model",
    matchedGroupIds: [],
    ...overrides,
  };
}

describe("resolveGatewayRateLimits", () => {
  it("matches all models when modelPatterns is empty and returns all matching rules", () => {
    const resolved = resolveGatewayRateLimits({
      ...baseParams,
      policies: [
        makePolicy({ id: "rl_1", name: "Per key", requestsPerMinute: 120 }),
        makePolicy({
          id: "rl_2",
          name: "Org cap",
          requestsPerMinute: 5000,
          callerScope: "shared",
          modelScope: "shared",
        }),
      ],
    });

    expect(resolved).toEqual([
      {
        key: "rl_1:key:key_1:model:conn_openai:gpt-4o",
        policy_id: "rl_1",
        name: "Per key",
        requests_per_minute: 120,
      },
      {
        key: "rl_2:shared:all",
        policy_id: "rl_2",
        name: "Org cap",
        requests_per_minute: 5000,
      },
    ]);
  });

  it("filters by include and exclude model patterns, including exclude-only rules", () => {
    const policies = [
      makePolicy({ id: "rl_openai", modelPatterns: ["openai-prod:*"] }),
      makePolicy({ id: "rl_anth", modelPatterns: ["anthropic:*"] }),
      makePolicy({ id: "rl_no_gpt4o", modelPatterns: ["-*gpt-4o*"] }),
      makePolicy({ id: "rl_no_opus", modelPatterns: ["-*opus*"] }),
    ];

    const resolved = resolveGatewayRateLimits({
      ...baseParams,
      policies,
    });

    expect(resolved.map((limit) => limit.policy_id)).toEqual([
      "rl_openai",
      "rl_no_opus",
    ]);
  });

  it("keys per_model, per_connection, and shared model scopes for direct and virtual models", () => {
    const policies = [
      makePolicy({ id: "p_model", modelScope: "per_model" }),
      makePolicy({ id: "p_conn", modelScope: "per_connection" }),
      makePolicy({ id: "p_shared", modelScope: "shared" }),
    ];

    const direct = resolveGatewayRateLimits({
      ...baseParams,
      providerModel: "GPT-4o",
      policies,
    });
    expect(direct.map((limit) => limit.key)).toEqual([
      "p_model:key:key_1:model:conn_openai:gpt-4o",
      "p_conn:key:key_1:conn:conn_openai",
      "p_shared:key:key_1:all",
    ]);

    const virtual = resolveGatewayRateLimits({
      ...baseParams,
      policySlug: "route:fast-fallback",
      virtualModelId: "vm_1",
      policies,
    });
    expect(virtual.map((limit) => limit.key)).toEqual([
      "p_model:key:key_1:vm:vm_1",
      "p_conn:key:key_1:conn:conn_openai",
      "p_shared:key:key_1:all",
    ]);
  });

  it("expands per_group to only matched groups when group-assigned, or all caller groups when org-assigned", () => {
    const groupAssigned = makePolicy({
      id: "rl_group_only",
      callerScope: "per_group",
      modelScope: "shared",
      matchedGroupIds: ["grp_eng"],
    });
    const orgAssigned = makePolicy({
      id: "rl_org",
      callerScope: "per_group",
      modelScope: "shared",
      matchedGroupIds: [],
    });

    const resolved = resolveGatewayRateLimits({
      ...baseParams,
      userGroupIds: ["grp_ml", "grp_eng"],
      policies: [groupAssigned, orgAssigned],
    });

    expect(resolved.map((limit) => limit.key)).toEqual([
      "rl_group_only:group:grp_eng:all",
      "rl_org:group:grp_eng:all",
      "rl_org:group:grp_ml:all",
    ]);
  });

  it("falls back to caller key/user counter for service-account keys and ungrouped callers", () => {
    const perUser = makePolicy({
      id: "rl_user",
      callerScope: "per_user",
      modelScope: "shared",
    });
    const perGroup = makePolicy({
      id: "rl_group",
      callerScope: "per_group",
      modelScope: "shared",
    });

    const serviceKey = resolveGatewayRateLimits({
      ...baseParams,
      userId: null,
      userGroupIds: [],
      policies: [perUser, perGroup],
    });
    expect(serviceKey.map((limit) => limit.key)).toEqual([
      "rl_user:key:key_1:all",
      "rl_group:key:key_1:all",
    ]);

    const ungroupedUser = resolveGatewayRateLimits({
      ...baseParams,
      userGroupIds: [],
      policies: [perUser, perGroup],
    });
    expect(ungroupedUser.map((limit) => limit.key)).toEqual([
      "rl_user:user:user_1:all",
      "rl_group:user:user_1:all",
    ]);
  });
});
