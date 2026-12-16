import type { PrismaClient } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import {
  GATEWAY_RATE_LIMIT_MAX_BULK_DELETE,
  GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import {
  type GatewayAssignedPolicyRecord,
  type GatewayPolicyBulkTarget,
  type GatewayPolicyRow,
  GatewayPolicyService,
  type GatewayPolicyTypeSpec,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import {
  type GatewayCachedRateLimitPolicy,
  type GatewayModelRateLimitConfig,
  GatewayModelRateLimitConfigSchema,
  type GatewayRateLimitCallerScope,
  type GatewayRateLimitModelScope,
  type GatewayRateLimitRow,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import type { GatewayTargetAssignmentInput } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const RATE_LIMIT_POLICY_SPEC: GatewayPolicyTypeSpec<GatewayModelRateLimitConfig> =
  {
    type: "MODEL_RATE_LIMIT",
    resourceType: "gatewayRateLimitPolicy",
    everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
    maxPerOrganization: GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION,
    maxBulkCount: GATEWAY_RATE_LIMIT_MAX_BULK_DELETE,
    messages: {
      plural: "rate limits",
      emptyAssignments: "Select who this rate limit applies to",
      duplicateName: "A rate limit with this name already exists",
      notFound: "Rate limit not found",
      concurrentEdit:
        "This rate limit changed while the dialog was open. Reload and try again.",
    },
    parseConfig: (raw) => GatewayModelRateLimitConfigSchema.parse(raw),
  };

/**
 * Extracts cached `MODEL_RATE_LIMIT` policies from a unified assigned-policy
 * query result, skipping any malformed config rows defensively.
 */
export function parseAssignedRateLimitPolicies(
  assigned: readonly GatewayAssignedPolicyRecord[],
): GatewayCachedRateLimitPolicy[] {
  const result: GatewayCachedRateLimitPolicy[] = [];
  for (const policy of assigned) {
    if (policy.type !== "MODEL_RATE_LIMIT") continue;
    const parsed = GatewayModelRateLimitConfigSchema.safeParse(policy.config);
    if (!parsed.success) {
      logger.warn("Skipping gateway rate limit policy with invalid config", {
        policyId: policy.id,
        error: parsed.error.message,
      });
      continue;
    }
    result.push({
      id: policy.id,
      name: policy.name,
      limits: parsed.data.limits,
      modelPatterns: parsed.data.modelPatterns,
      callerScope: parsed.data.callerScope,
      modelScope: parsed.data.modelScope,
      matchedGroupIds: policy.matchedGroupIds,
    });
  }
  return result;
}

type RateLimitConfigInput = {
  requestsPerMinute: number;
  modelPatterns: string[];
  callerScope: GatewayRateLimitCallerScope;
  modelScope: GatewayRateLimitModelScope;
};

export class GatewayRateLimitService {
  private readonly policies: GatewayPolicyService;

  constructor(prisma: PrismaClient) {
    this.policies = new GatewayPolicyService(prisma);
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    viewer: { canManageGateway: boolean; userId: string };
  }) {
    const page = await this.policies.list(RATE_LIMIT_POLICY_SPEC, params);
    return { ...page, policies: page.policies.map(toRateLimitRow) };
  }

  async create(
    params: RateLimitConfigInput & {
      organizationId: string;
      name: string;
      assignments: GatewayTargetAssignmentInput[];
      session: OrgAuthedContext["session"];
    },
  ) {
    const created = await this.policies.create(RATE_LIMIT_POLICY_SPEC, {
      ...params,
      config: toRateLimitConfig(params),
    });
    return toRateLimitRow(created);
  }

  async update(
    params: RateLimitConfigInput & {
      organizationId: string;
      id: string;
      name: string;
      expectedUpdatedAt?: Date;
      assignments: GatewayTargetAssignmentInput[];
      session: OrgAuthedContext["session"];
    },
  ) {
    const updated = await this.policies.update(RATE_LIMIT_POLICY_SPEC, {
      ...params,
      config: toRateLimitConfig(params),
    });
    return toRateLimitRow(updated);
  }

  setAssignmentsForMany(params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    return this.policies.setAssignmentsForMany(RATE_LIMIT_POLICY_SPEC, params);
  }

  deleteMany(params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    session: OrgAuthedContext["session"];
  }) {
    return this.policies.deleteMany(RATE_LIMIT_POLICY_SPEC, params);
  }
}

function toRateLimitConfig(
  params: RateLimitConfigInput,
): GatewayModelRateLimitConfig {
  return {
    limits: [
      { metric: "requests", window: "minute", value: params.requestsPerMinute },
    ],
    modelPatterns: params.modelPatterns,
    callerScope: params.callerScope,
    modelScope: params.modelScope,
  };
}

function toRateLimitRow(
  row: GatewayPolicyRow<GatewayModelRateLimitConfig>,
): GatewayRateLimitRow {
  return {
    id: row.id,
    name: row.name,
    requestsPerMinute: row.config.limits[0]!.value,
    modelPatterns: row.config.modelPatterns,
    callerScope: row.config.callerScope,
    modelScope: row.config.modelScope,
    updatedAt: row.updatedAt,
    assignments: row.assignments,
  };
}
