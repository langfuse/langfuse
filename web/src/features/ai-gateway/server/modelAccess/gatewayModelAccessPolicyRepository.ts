import { randomUUID } from "crypto";
import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import { toGatewayTargetAssignmentCreateData } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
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
    includeGroups?: boolean;
  }) {
    const includeGroups = params.includeGroups ?? true;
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

  /**
   * Race-safe seed for the initial Everyone (`ORGANIZATION`) Default policy
   * inside a `createConnection` transaction. Concurrent first-connection
   * requests hit `ON CONFLICT DO NOTHING` instead of aborting the transaction.
   */
  async seedDefaultPolicyIfAbsent(params: {
    organizationId: string;
    name: string;
    allowedModels: readonly string[];
    onlyPricedModels: boolean;
    createdBy: string | null;
  }) {
    const policyId = `pol_${randomUUID()}`;
    const assignmentId = `pol_assign_${randomUUID()}`;
    const allowedModelsJson = JSON.stringify(params.allowedModels);
    await this.prisma.$executeRaw`
      WITH inserted_policy AS (
        INSERT INTO "gateway_model_access_policies"
          ("id", "organization_id", "name", "allowed_models", "only_priced_models", "created_by")
        SELECT
          ${policyId},
          ${params.organizationId},
          ${params.name},
          ${allowedModelsJson}::jsonb,
          ${params.onlyPricedModels},
          ${params.createdBy}
        WHERE NOT EXISTS (
          SELECT 1
          FROM "gateway_model_access_policy_assignments"
          WHERE "organization_id" = ${params.organizationId}
            AND "scope" = 'ORGANIZATION'
        )
        ON CONFLICT ("organization_id", "name") DO NOTHING
        RETURNING "id"
      )
      INSERT INTO "gateway_model_access_policy_assignments"
        ("id", "policy_id", "organization_id", "scope")
      SELECT
        ${assignmentId},
        "id",
        ${params.organizationId},
        'ORGANIZATION'::"GatewayModelAccessAssignmentScope"
      FROM inserted_policy
      ON CONFLICT ("organization_id") WHERE "scope" = 'ORGANIZATION' DO NOTHING
    `;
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
            toGatewayTargetAssignmentCreateData(
              params.organizationId,
              assignment,
            ),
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
            toGatewayTargetAssignmentCreateData(
              params.organizationId,
              assignment,
            ),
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
          ...toGatewayTargetAssignmentCreateData(
            params.organizationId,
            assignment,
          ),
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
      SET
        allowed_models = (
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
        ),
        updated_at = CURRENT_TIMESTAMP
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
