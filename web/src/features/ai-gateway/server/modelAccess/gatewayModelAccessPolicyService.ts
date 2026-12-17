import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import {
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { GatewayPolicyRepository } from "@/src/features/ai-gateway/server/policies/gatewayPolicyRepository";
import {
  type GatewayAssignedPolicyRecord,
  type GatewayPolicyBulkTarget,
  type GatewayPolicyRow,
  GatewayPolicyService,
  type GatewayPolicyTypeSpec,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import {
  type GatewayEffectiveModelAccessPolicy,
  type GatewayModelAccessConfig,
  GatewayModelAccessConfigSchema,
  type GatewayModelAccessPolicyRow,
  type GatewayReasoningLevel,
} from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import type { GatewayTargetAssignmentInput } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const MODEL_ACCESS_POLICY_SPEC: GatewayPolicyTypeSpec<GatewayModelAccessConfig> =
  {
    type: "MODEL_ACCESS",
    resourceType: "gatewayModelAccessPolicy",
    everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
    maxPerOrganization: GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION,
    maxBulkCount: GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE,
    singleDefaultPolicy: true,
    messages: {
      plural: "model access policies",
      emptyAssignments: "Select who this policy applies to",
      duplicateName: "A model access policy with this name already exists",
      duplicateDefaultPolicy:
        "Another policy already applies to Everyone (default). Edit or delete it first.",
      bulkDefaultPolicy: "Only one policy can apply to Everyone (default)",
      notFound: "Model access policy not found",
      concurrentEdit:
        "This policy changed while the dialog was open. Reload and try again.",
    },
    parseConfig: (raw) => GatewayModelAccessConfigSchema.parse(raw),
  };

/**
 * Extracts effective `MODEL_ACCESS` policies from a unified assigned-policy
 * query result. Policies assigned to a caller's GROUP, USER, or API_KEY replace
 * any ORGANIZATION ("Everyone") policy (unioned when multiple match).
 */
export function parseAssignedModelAccessPolicies(
  assigned: readonly GatewayAssignedPolicyRecord[],
): GatewayEffectiveModelAccessPolicy[] {
  const modelAccess = assigned.filter(
    (policy) => policy.type === "MODEL_ACCESS",
  );
  const specific = modelAccess.filter((policy) => !policy.isOrgWide);
  // Select the active tier before parsing configs so a malformed specific
  // policy fails closed instead of falling back to the org-wide default.
  const active =
    specific.length > 0
      ? specific
      : modelAccess.filter((policy) => policy.isOrgWide);

  const result: GatewayEffectiveModelAccessPolicy[] = [];
  for (const policy of active) {
    const parsed = parseEffectivePolicyConfig(policy.id, policy.config);
    if (parsed) result.push(parsed);
  }
  return result;
}

export class GatewayModelAccessPolicyService {
  private readonly policies: GatewayPolicyService;

  constructor(prisma: PrismaClient) {
    this.policies = new GatewayPolicyService(prisma);
  }

  /**
   * Pattern lists governing a gateway key (or user), in the resolve cache's
   * shape. If no policy matches at all (e.g. Everyone policy was deleted),
   * returns `[]` (no models allowed).
   */
  async resolveForKey(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
    includeGroups?: boolean;
  }): Promise<GatewayEffectiveModelAccessPolicy[]> {
    const assigned = await this.policies.resolveAssignedForKey({
      ...params,
      types: ["MODEL_ACCESS"],
    });
    return parseAssignedModelAccessPolicies(assigned);
  }

  /**
   * Policies reachable by at least one caller in the organization (every
   * policy with at least one assignment). Used for org-wide connection counts
   * and unpriced model banners.
   */
  async resolveOrgEffective(
    organizationId: string,
  ): Promise<GatewayEffectiveModelAccessPolicy[]> {
    const rows = await this.policies.findAllWithAssignments(
      MODEL_ACCESS_POLICY_SPEC,
      organizationId,
    );
    const result: GatewayEffectiveModelAccessPolicy[] = [];
    for (const row of rows) {
      const parsed = parseEffectivePolicyConfig(row.id, row.config);
      if (parsed) result.push(parsed);
    }
    return result;
  }

  /**
   * On an organization's very first connection (when no policies exist yet),
   * creates a normal "Default" (`*`, priced models only -> Everyone) policy so
   * new gateways work out of the box without exposing unpriced models. Never
   * mutates existing policies on subsequent connections.
   */
  async ensureDefaultPolicyForNewConnection(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      existingConnectionCount: number;
      userId: string;
    },
  ) {
    if (params.existingConnectionCount > 0) return;
    const repo = new GatewayPolicyRepository(tx);
    await repo.lockOrganizationForPolicyType(
      params.organizationId,
      "MODEL_ACCESS",
    );
    const existingCount = await repo.countByOrganization({
      organizationId: params.organizationId,
      type: "MODEL_ACCESS",
    });
    if (existingCount > 0) return;

    await repo.create({
      organizationId: params.organizationId,
      type: "MODEL_ACCESS",
      name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
      config: {
        modelPatterns: [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
        onlyPricedModels: true,
        ...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
      },
      assignments: [{ scope: "ORGANIZATION" }],
      createdBy: params.userId,
    });
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    viewer: { canManageGateway: boolean; userId: string };
  }) {
    const [page, defaultPolicyId] = await Promise.all([
      this.policies.list(MODEL_ACCESS_POLICY_SPEC, params),
      this.policies.findDefaultPolicyId(
        MODEL_ACCESS_POLICY_SPEC,
        params.organizationId,
      ),
    ]);
    return {
      ...page,
      policies: page.policies.map(toModelAccessPolicyRow),
      defaultPolicyId,
    };
  }

  listMatching(params: { organizationId: string; searchQuery?: string }) {
    return this.policies.listMatching(MODEL_ACCESS_POLICY_SPEC, params);
  }

  async create(params: {
    organizationId: string;
    name: string;
    allowedModels: string[];
    onlyPricedModels: boolean;
    allowFastMode: boolean;
    maxReasoningLevel: GatewayReasoningLevel | null;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const created = await this.policies.create(MODEL_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      name: params.name,
      config: {
        modelPatterns: params.allowedModels,
        onlyPricedModels: params.onlyPricedModels,
        allowFastMode: params.allowFastMode,
        maxReasoningLevel: params.maxReasoningLevel,
      },
      assignments: params.assignments,
      session: params.session,
    });
    return toModelAccessPolicyRow(created);
  }

  async update(params: {
    organizationId: string;
    id: string;
    name: string;
    allowedModels: string[];
    onlyPricedModels: boolean;
    allowFastMode?: boolean;
    maxReasoningLevel?: GatewayReasoningLevel | null;
    expectedUpdatedAt?: Date;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const updated = await this.policies.update(MODEL_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      id: params.id,
      name: params.name,
      config: (existing) => ({
        modelPatterns: params.allowedModels,
        onlyPricedModels: params.onlyPricedModels,
        allowFastMode: params.allowFastMode ?? existing.allowFastMode,
        maxReasoningLevel:
          params.maxReasoningLevel !== undefined
            ? params.maxReasoningLevel
            : existing.maxReasoningLevel,
      }),
      expectedUpdatedAt: params.expectedUpdatedAt,
      assignments: params.assignments,
      session: params.session,
    });
    return toModelAccessPolicyRow(updated);
  }

  setAssignmentsForMany(params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    return this.policies.setAssignmentsForMany(
      MODEL_ACCESS_POLICY_SPEC,
      params,
    );
  }

  deleteMany(params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    session: OrgAuthedContext["session"];
  }) {
    return this.policies.deleteMany(MODEL_ACCESS_POLICY_SPEC, params);
  }
}

function parseEffectivePolicyConfig(
  policyId: string,
  rawConfig: unknown,
): GatewayEffectiveModelAccessPolicy | null {
  const parsed = GatewayModelAccessConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    logger.warn("Skipping gateway model access policy with invalid config", {
      policyId,
      error: parsed.error.message,
    });
    return null;
  }
  return {
    allowedModels: parsed.data.modelPatterns,
    onlyPricedModels: parsed.data.onlyPricedModels,
    allowFastMode: parsed.data.allowFastMode,
    maxReasoningLevel: parsed.data.maxReasoningLevel,
  };
}

function toModelAccessPolicyRow(
  row: GatewayPolicyRow<GatewayModelAccessConfig>,
): GatewayModelAccessPolicyRow {
  return {
    id: row.id,
    name: row.name,
    allowedModels: row.config.modelPatterns,
    onlyPricedModels: row.config.onlyPricedModels,
    allowFastMode: row.config.allowFastMode,
    maxReasoningLevel: row.config.maxReasoningLevel,
    updatedAt: row.updatedAt,
    assignments: row.assignments,
  };
}
