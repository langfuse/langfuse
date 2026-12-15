import type {
  GatewayRateLimitCallerScope as PrismaGatewayRateLimitCallerScope,
  GatewayRateLimitModelScope as PrismaGatewayRateLimitModelScope,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import {
  GATEWAY_TARGET_ASSIGNMENT_SELECT,
  toGatewayTargetAssignmentCreateData,
} from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import type { GatewayRateLimitAssignmentInput } from "@/src/features/ai-gateway/types/gatewayRateLimit";

const RATE_LIMIT_POLICY_SELECT = {
  id: true,
  organizationId: true,
  name: true,
  requestsPerMinute: true,
  modelPatterns: true,
  callerScope: true,
  modelScope: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
  assignments: {
    select: GATEWAY_TARGET_ASSIGNMENT_SELECT,
    orderBy: [
      { scope: "asc" as const },
      { createdAt: "asc" as const },
    ] satisfies Prisma.GatewayRateLimitPolicyAssignmentOrderByWithRelationInput[],
  },
} satisfies Prisma.GatewayRateLimitPolicySelect;

export type GatewayRateLimitPolicyRecord =
  Prisma.GatewayRateLimitPolicyGetPayload<{
    select: typeof RATE_LIMIT_POLICY_SELECT;
  }>;

export class GatewayRateLimitRepository {
  constructor(
    private readonly prisma: PrismaClient | Prisma.TransactionClient,
  ) {}

  /**
   * Loads every rate limit rule assigned to the caller via ORGANIZATION
   * ("Everyone"), API_KEY, USER, or GROUP membership in one query, together
   * with only the matching assignments for this caller.
   */
  findAssigned(params: {
    organizationId: string;
    apiKeyId: string;
    userId: string | null;
    includeGroups?: boolean;
  }) {
    const includeGroups = params.includeGroups ?? true;
    const matchingAssignmentWhere: Prisma.GatewayRateLimitPolicyAssignmentWhereInput =
      {
        OR: [
          { scope: "ORGANIZATION" },
          { apiKeyId: params.apiKeyId },
          ...(params.userId
            ? [
                { userId: params.userId },
                ...(includeGroups
                  ? [
                      {
                        scope: "GROUP" as const,
                        group: {
                          orgId: params.organizationId,
                          members: {
                            some: {
                              organizationMembership: {
                                orgId: params.organizationId,
                                userId: params.userId,
                              },
                            },
                          },
                        },
                      },
                    ]
                  : []),
              ]
            : []),
        ],
      };

    return this.prisma.gatewayRateLimitPolicy.findMany({
      where: {
        organizationId: params.organizationId,
        assignments: { some: matchingAssignmentWhere },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        requestsPerMinute: true,
        modelPatterns: true,
        callerScope: true,
        modelScope: true,
        assignments: {
          where: matchingAssignmentWhere,
          select: { scope: true, groupId: true },
        },
      },
    });
  }

  async listPage(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }) {
    const where = toRateLimitWhere(params);
    const hasSearch = Boolean(params.searchQuery);
    const [rows, totalCount, organizationCount] = await Promise.all([
      this.prisma.gatewayRateLimitPolicy.findMany({
        where,
        select: RATE_LIMIT_POLICY_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
      }),
      this.prisma.gatewayRateLimitPolicy.count({ where }),
      hasSearch
        ? this.countByOrganization(params.organizationId)
        : Promise.resolve(null),
    ]);
    return {
      rows,
      totalCount,
      organizationCount: organizationCount ?? totalCount,
    };
  }

  countByOrganization(organizationId: string) {
    return this.prisma.gatewayRateLimitPolicy.count({
      where: { organizationId },
    });
  }

  listMatching(params: { organizationId: string; searchQuery?: string }) {
    return this.prisma.gatewayRateLimitPolicy.findMany({
      where: toRateLimitWhere(params),
      select: { id: true, name: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  findById(params: { organizationId: string; id: string }) {
    return this.prisma.gatewayRateLimitPolicy.findFirst({
      where: {
        organizationId: params.organizationId,
        id: params.id,
      },
      select: RATE_LIMIT_POLICY_SELECT,
    });
  }

  findByIds(params: { organizationId: string; ids: string[] }) {
    if (params.ids.length === 0) return Promise.resolve([]);
    return this.prisma.gatewayRateLimitPolicy.findMany({
      where: {
        organizationId: params.organizationId,
        id: { in: params.ids },
      },
      select: RATE_LIMIT_POLICY_SELECT,
    });
  }

  async lockOrganizationForPolicyCreate(organizationId: string) {
    await this.prisma
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`gateway_rate_limit_policy:${organizationId}`}))`;
  }

  create(params: {
    organizationId: string;
    name: string;
    requestsPerMinute: number;
    modelPatterns: string[];
    callerScope: PrismaGatewayRateLimitCallerScope;
    modelScope: PrismaGatewayRateLimitModelScope;
    assignments: GatewayRateLimitAssignmentInput[];
    createdBy: string | null;
  }) {
    return this.prisma.gatewayRateLimitPolicy.create({
      data: {
        organizationId: params.organizationId,
        name: params.name,
        requestsPerMinute: params.requestsPerMinute,
        modelPatterns: params.modelPatterns,
        callerScope: params.callerScope,
        modelScope: params.modelScope,
        createdBy: params.createdBy,
        assignments: {
          create: params.assignments.map((assignment) =>
            toGatewayTargetAssignmentCreateData(
              params.organizationId,
              assignment,
            ),
          ),
        },
      },
      select: RATE_LIMIT_POLICY_SELECT,
    });
  }

  async update(params: {
    organizationId: string;
    id: string;
    name: string;
    requestsPerMinute: number;
    modelPatterns: string[];
    callerScope: PrismaGatewayRateLimitCallerScope;
    modelScope: PrismaGatewayRateLimitModelScope;
    expectedUpdatedAt?: Date;
    assignments: GatewayRateLimitAssignmentInput[];
  }) {
    if (params.expectedUpdatedAt !== undefined) {
      const result = await this.prisma.gatewayRateLimitPolicy.updateMany({
        where: {
          id: params.id,
          organizationId: params.organizationId,
          updatedAt: params.expectedUpdatedAt,
        },
        data: {
          name: params.name,
          requestsPerMinute: params.requestsPerMinute,
          modelPatterns: params.modelPatterns,
          callerScope: params.callerScope,
          modelScope: params.modelScope,
          updatedAt: new Date(),
        },
      });
      if (result.count === 0) return null;
      await this.prisma.gatewayRateLimitPolicyAssignment.deleteMany({
        where: { policyId: params.id, organizationId: params.organizationId },
      });
      await this.prisma.gatewayRateLimitPolicyAssignment.createMany({
        data: params.assignments.map((assignment) => ({
          policyId: params.id,
          ...toGatewayTargetAssignmentCreateData(
            params.organizationId,
            assignment,
          ),
        })),
      });
      return this.findById({
        organizationId: params.organizationId,
        id: params.id,
      });
    }

    await this.prisma.gatewayRateLimitPolicyAssignment.deleteMany({
      where: { policyId: params.id, organizationId: params.organizationId },
    });
    return this.prisma.gatewayRateLimitPolicy.update({
      where: { id: params.id },
      data: {
        name: params.name,
        requestsPerMinute: params.requestsPerMinute,
        modelPatterns: params.modelPatterns,
        callerScope: params.callerScope,
        modelScope: params.modelScope,
        assignments: {
          create: params.assignments.map((assignment) =>
            toGatewayTargetAssignmentCreateData(
              params.organizationId,
              assignment,
            ),
          ),
        },
      },
      select: RATE_LIMIT_POLICY_SELECT,
    });
  }

  async replaceAssignmentsForIds(params: {
    organizationId: string;
    ids: string[];
    assignments: GatewayRateLimitAssignmentInput[];
  }) {
    if (params.ids.length === 0) return [];
    await this.prisma.gatewayRateLimitPolicyAssignment.deleteMany({
      where: {
        organizationId: params.organizationId,
        policyId: { in: params.ids },
      },
    });
    await this.prisma.gatewayRateLimitPolicyAssignment.createMany({
      data: params.ids.flatMap((policyId) =>
        params.assignments.map((assignment) => ({
          policyId,
          ...toGatewayTargetAssignmentCreateData(
            params.organizationId,
            assignment,
          ),
        })),
      ),
    });
    await this.prisma.gatewayRateLimitPolicy.updateMany({
      where: {
        organizationId: params.organizationId,
        id: { in: params.ids },
      },
      data: { updatedAt: new Date() },
    });
    return this.findByIds({
      organizationId: params.organizationId,
      ids: params.ids,
    });
  }

  deleteMany(params: { organizationId: string; ids: string[] }) {
    if (params.ids.length === 0) return Promise.resolve({ count: 0 });
    return this.prisma.gatewayRateLimitPolicy.deleteMany({
      where: {
        organizationId: params.organizationId,
        id: { in: params.ids },
      },
    });
  }

  /**
   * Rewrites explicit `previousName:` / `-previousName:` prefixes in rule
   * model patterns when a connection is renamed.
   */
  async renameConnectionInModelPatterns(
    tx: Prisma.TransactionClient,
    params: { organizationId: string; previousName: string; name: string },
  ) {
    const include = `${params.previousName}:`;
    const exclude = `-${include}`;
    await tx.$executeRaw`
      UPDATE gateway_rate_limit_policies AS p
      SET
        model_patterns = (
          SELECT jsonb_agg(
            CASE
              WHEN lower(left(e.pattern, char_length(${include}::text))) = lower(${include}::text)
                THEN ${`${params.name}:`}::text || substr(e.pattern, char_length(${include}::text) + 1)
              WHEN lower(left(e.pattern, char_length(${exclude}::text))) = lower(${exclude}::text)
                THEN ${`-${params.name}:`}::text || substr(e.pattern, char_length(${exclude}::text) + 1)
              ELSE e.pattern
            END
            ORDER BY e.position
          )
          FROM jsonb_array_elements_text(p.model_patterns) WITH ORDINALITY AS e(pattern, position)
        ),
        updated_at = CURRENT_TIMESTAMP
      WHERE p.organization_id = ${params.organizationId}
        AND jsonb_typeof(p.model_patterns) = 'array'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(p.model_patterns) AS pat(pattern)
          WHERE lower(left(pat.pattern, char_length(${include}::text))) = lower(${include}::text)
            OR lower(left(pat.pattern, char_length(${exclude}::text))) = lower(${exclude}::text)
        )
    `;
  }
}

function toRateLimitWhere(params: {
  organizationId: string;
  searchQuery?: string;
}): Prisma.GatewayRateLimitPolicyWhereInput {
  return {
    organizationId: params.organizationId,
    ...(params.searchQuery
      ? {
          name: {
            contains: escapeSqlLikePattern(params.searchQuery),
            mode: "insensitive",
          },
        }
      : {}),
  };
}
