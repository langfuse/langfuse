import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import { gatewayApiKeyWhere } from "@/src/features/ai-gateway/server/apiKey/gatewayApiKeyRepository";
import type { GatewayModelAccessPolicyAssignmentInput } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";

const POLICY_SELECT = {
  id: true,
  organizationId: true,
  name: true,
  allowedModels: true,
  onlyPricedModels: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
  assignments: {
    select: {
      id: true,
      scope: true,
      apiKeyId: true,
      userId: true,
      groupId: true,
      apiKey: {
        select: {
          id: true,
          note: true,
          displaySecretKey: true,
          userId: true,
        },
      },
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      group: {
        select: {
          id: true,
          displayName: true,
        },
      },
    },
    orderBy: [
      { scope: "asc" as const },
      { createdAt: "asc" as const },
    ] satisfies Prisma.GatewayModelAccessPolicyAssignmentOrderByWithRelationInput[],
  },
} satisfies Prisma.GatewayModelAccessPolicySelect;

export type GatewayModelAccessPolicyRecord =
  Prisma.GatewayModelAccessPolicyGetPayload<{
    select: typeof POLICY_SELECT;
  }>;

export class GatewayModelAccessPolicyRepository {
  constructor(
    private readonly prisma: PrismaClient | Prisma.TransactionClient,
  ) {}

  /**
   * Loads every policy assigned to the caller via ORGANIZATION ("Everyone"),
   * API_KEY, USER, or GROUP membership in one query.
   */
  findAssigned(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
  }) {
    return this.prisma.gatewayModelAccessPolicy.findMany({
      where: {
        organizationId: params.organizationId,
        assignments: {
          some: {
            OR: [
              { scope: "ORGANIZATION" },
              ...(params.apiKeyId ? [{ apiKeyId: params.apiKeyId }] : []),
              ...(params.userId
                ? [
                    { userId: params.userId },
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
            ],
          },
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        allowedModels: true,
        onlyPricedModels: true,
        assignments: {
          select: { scope: true },
        },
      },
    });
  }

  findAllWithAssignmentsCount(organizationId: string) {
    return this.prisma.gatewayModelAccessPolicy.findMany({
      where: { organizationId },
      select: {
        id: true,
        name: true,
        allowedModels: true,
        onlyPricedModels: true,
        assignments: { select: { scope: true } },
        _count: { select: { assignments: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }

  updatePatternsById(params: { id: string; allowedModels: string[] }) {
    return this.prisma.gatewayModelAccessPolicy.update({
      where: { id: params.id },
      data: { allowedModels: params.allowedModels },
      select: POLICY_SELECT,
    });
  }

  async listPage(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }) {
    const where = toPolicyWhere(params);
    const hasSearch = Boolean(params.searchQuery);
    const [rows, totalCount, organizationCount, defaultPolicyId] =
      await Promise.all([
        this.prisma.gatewayModelAccessPolicy.findMany({
          where,
          select: POLICY_SELECT,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: params.page * params.limit,
          take: params.limit,
        }),
        this.prisma.gatewayModelAccessPolicy.count({ where }),
        hasSearch
          ? this.countByOrganization(params.organizationId)
          : Promise.resolve(null),
        this.findDefaultPolicyId(params.organizationId),
      ]);
    return {
      rows,
      totalCount,
      organizationCount: organizationCount ?? totalCount,
      defaultPolicyId,
    };
  }

  async findDefaultPolicyId(organizationId: string): Promise<string | null> {
    const assignment =
      await this.prisma.gatewayModelAccessPolicyAssignment.findFirst({
        where: { organizationId, scope: "ORGANIZATION" },
        select: { policyId: true },
      });
    return assignment?.policyId ?? null;
  }

  countByOrganization(organizationId: string) {
    return this.prisma.gatewayModelAccessPolicy.count({
      where: { organizationId },
    });
  }

  listMatching(params: { organizationId: string; searchQuery?: string }) {
    return this.prisma.gatewayModelAccessPolicy.findMany({
      where: toPolicyWhere(params),
      select: { id: true, name: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  findById(params: { organizationId: string; id: string }) {
    return this.prisma.gatewayModelAccessPolicy.findFirst({
      where: {
        organizationId: params.organizationId,
        id: params.id,
      },
      select: POLICY_SELECT,
    });
  }

  findByIds(params: { organizationId: string; ids: string[] }) {
    if (params.ids.length === 0) return Promise.resolve([]);
    return this.prisma.gatewayModelAccessPolicy.findMany({
      where: {
        organizationId: params.organizationId,
        id: { in: params.ids },
      },
      select: POLICY_SELECT,
    });
  }

  create(params: {
    organizationId: string;
    name: string;
    allowedModels: string[];
    onlyPricedModels: boolean;
    assignments: GatewayModelAccessPolicyAssignmentInput[];
    createdBy: string | null;
  }) {
    return this.prisma.gatewayModelAccessPolicy.create({
      data: {
        organizationId: params.organizationId,
        name: params.name,
        allowedModels: params.allowedModels,
        onlyPricedModels: params.onlyPricedModels,
        createdBy: params.createdBy,
        assignments: {
          create: params.assignments.map((assignment) =>
            toAssignmentCreateData(params.organizationId, assignment),
          ),
        },
      },
      select: POLICY_SELECT,
    });
  }

  async update(params: {
    organizationId: string;
    id: string;
    name: string;
    allowedModels: string[];
    onlyPricedModels: boolean;
    expectedUpdatedAt?: Date;
    assignments: GatewayModelAccessPolicyAssignmentInput[];
  }) {
    if (params.expectedUpdatedAt !== undefined) {
      const result = await this.prisma.gatewayModelAccessPolicy.updateMany({
        where: {
          id: params.id,
          organizationId: params.organizationId,
          updatedAt: params.expectedUpdatedAt,
        },
        data: {
          name: params.name,
          allowedModels: params.allowedModels,
          onlyPricedModels: params.onlyPricedModels,
          updatedAt: new Date(),
        },
      });
      if (result.count === 0) return null;
      await this.prisma.gatewayModelAccessPolicyAssignment.deleteMany({
        where: { policyId: params.id, organizationId: params.organizationId },
      });
      await this.prisma.gatewayModelAccessPolicyAssignment.createMany({
        data: params.assignments.map((assignment) => ({
          policyId: params.id,
          ...toAssignmentCreateData(params.organizationId, assignment),
        })),
      });
      return this.findById({
        organizationId: params.organizationId,
        id: params.id,
      });
    }

    await this.prisma.gatewayModelAccessPolicyAssignment.deleteMany({
      where: { policyId: params.id, organizationId: params.organizationId },
    });
    return this.prisma.gatewayModelAccessPolicy.update({
      where: { id: params.id },
      data: {
        name: params.name,
        allowedModels: params.allowedModels,
        onlyPricedModels: params.onlyPricedModels,
        assignments: {
          create: params.assignments.map((assignment) =>
            toAssignmentCreateData(params.organizationId, assignment),
          ),
        },
      },
      select: POLICY_SELECT,
    });
  }

  async replaceAssignmentsForIds(params: {
    organizationId: string;
    ids: string[];
    assignments: GatewayModelAccessPolicyAssignmentInput[];
  }) {
    if (params.ids.length === 0) return [];
    await this.prisma.gatewayModelAccessPolicyAssignment.deleteMany({
      where: {
        organizationId: params.organizationId,
        policyId: { in: params.ids },
      },
    });
    await this.prisma.gatewayModelAccessPolicyAssignment.createMany({
      data: params.ids.flatMap((policyId) =>
        params.assignments.map((assignment) => ({
          policyId,
          ...toAssignmentCreateData(params.organizationId, assignment),
        })),
      ),
    });
    await this.prisma.gatewayModelAccessPolicy.updateMany({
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
    return this.prisma.gatewayModelAccessPolicy.deleteMany({
      where: {
        organizationId: params.organizationId,
        id: { in: params.ids },
      },
    });
  }

  async findValidTargetIds(params: {
    organizationId: string;
    apiKeyIds: string[];
    userIds: string[];
    groupIds: string[];
  }) {
    const [apiKeys, memberships, groups] = await Promise.all([
      params.apiKeyIds.length > 0
        ? this.prisma.apiKey.findMany({
            where: {
              ...gatewayApiKeyWhere({ organizationId: params.organizationId }),
              gatewayAssociation: { isNot: null },
              id: { in: params.apiKeyIds },
            },
            select: { id: true },
          })
        : Promise.resolve([]),
      params.userIds.length > 0
        ? this.prisma.organizationMembership.findMany({
            where: {
              orgId: params.organizationId,
              userId: { in: params.userIds },
            },
            select: { userId: true },
          })
        : Promise.resolve([]),
      params.groupIds.length > 0
        ? this.prisma.group.findMany({
            where: {
              orgId: params.organizationId,
              id: { in: params.groupIds },
            },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);

    return {
      apiKeyIds: new Set(apiKeys.map(({ id }) => id)),
      userIds: new Set(memberships.map(({ userId }) => userId)),
      groupIds: new Set(groups.map(({ id }) => id)),
    };
  }

  /**
   * Rewrites explicit `previousName:` / `-previousName:` prefixes in policy
   * patterns when a connection is renamed, matching API key pattern rewrites.
   */
  async renameConnectionInModelPatterns(
    tx: Prisma.TransactionClient,
    params: { organizationId: string; previousName: string; name: string },
  ) {
    const include = `${params.previousName}:`;
    const exclude = `-${include}`;
    await tx.$executeRaw`
      UPDATE gateway_model_access_policies AS p
      SET allowed_models = (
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
        FROM jsonb_array_elements_text(p.allowed_models) WITH ORDINALITY AS e(pattern, position)
      )
      WHERE p.organization_id = ${params.organizationId}
        AND jsonb_typeof(p.allowed_models) = 'array'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(p.allowed_models) AS pat(pattern)
          WHERE lower(left(pat.pattern, char_length(${include}::text))) = lower(${include}::text)
            OR lower(left(pat.pattern, char_length(${exclude}::text))) = lower(${exclude}::text)
        )
    `;
  }
}

function toPolicyWhere(params: {
  organizationId: string;
  searchQuery?: string;
}): Prisma.GatewayModelAccessPolicyWhereInput {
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

function toAssignmentCreateData(
  organizationId: string,
  assignment: GatewayModelAccessPolicyAssignmentInput,
) {
  switch (assignment.scope) {
    case "ORGANIZATION":
      return { organizationId, scope: "ORGANIZATION" as const };
    case "API_KEY":
      return {
        organizationId,
        scope: "API_KEY" as const,
        apiKeyId: assignment.apiKeyId,
      };
    case "USER":
      return {
        organizationId,
        scope: "USER" as const,
        userId: assignment.userId,
      };
    case "GROUP":
      return {
        organizationId,
        scope: "GROUP" as const,
        groupId: assignment.groupId,
      };
  }
}
