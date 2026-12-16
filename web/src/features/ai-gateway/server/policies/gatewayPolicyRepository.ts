import type {
  GatewayPolicyType,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import {
  GATEWAY_TARGET_ASSIGNMENT_SELECT,
  toGatewayTargetAssignmentCreateData,
} from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import type { GatewayTargetAssignmentInput } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

const GATEWAY_POLICY_SELECT = {
  id: true,
  organizationId: true,
  type: true,
  name: true,
  config: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
  assignments: {
    select: GATEWAY_TARGET_ASSIGNMENT_SELECT,
    orderBy: [
      { scope: "asc" as const },
      { createdAt: "asc" as const },
    ] satisfies Prisma.GatewayPolicyAssignmentOrderByWithRelationInput[],
  },
} satisfies Prisma.GatewayPolicySelect;

export type GatewayPolicyRecord = Prisma.GatewayPolicyGetPayload<{
  select: typeof GATEWAY_POLICY_SELECT;
}>;

export class GatewayPolicyRepository {
  constructor(
    private readonly prisma: PrismaClient | Prisma.TransactionClient,
  ) {}

  /**
   * Loads every unified gateway policy (across the requested `types`, or all
   * types when omitted) assigned to the caller via ORGANIZATION ("Everyone"),
   * API_KEY, USER, or GROUP membership in a single query, together with only
   * the matching assignments for this caller.
   */
  findAssigned(params: {
    organizationId: string;
    apiKeyId: string;
    userId: string | null;
    includeGroups?: boolean;
    types?: readonly GatewayPolicyType[];
  }) {
    const includeGroups = params.includeGroups ?? true;
    const matchingAssignmentWhere: Prisma.GatewayPolicyAssignmentWhereInput = {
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

    return this.prisma.gatewayPolicy.findMany({
      where: {
        organizationId: params.organizationId,
        ...(params.types !== undefined
          ? { type: { in: [...params.types] } }
          : {}),
        assignments: { some: matchingAssignmentWhere },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        type: true,
        name: true,
        config: true,
        assignments: {
          where: matchingAssignmentWhere,
          select: { scope: true, groupId: true },
        },
      },
    });
  }

  async listPage(params: {
    organizationId: string;
    type: GatewayPolicyType;
    searchQuery?: string;
    page: number;
    limit: number;
  }) {
    const where = toPolicyWhere(params);
    const hasSearch = Boolean(params.searchQuery);
    const [rows, totalCount, organizationCount] = await Promise.all([
      this.prisma.gatewayPolicy.findMany({
        where,
        select: GATEWAY_POLICY_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
      }),
      this.prisma.gatewayPolicy.count({ where }),
      hasSearch
        ? this.countByOrganization({
            organizationId: params.organizationId,
            type: params.type,
          })
        : Promise.resolve(null),
    ]);
    return {
      rows,
      totalCount,
      organizationCount: organizationCount ?? totalCount,
    };
  }

  countByOrganization(params: {
    organizationId: string;
    type: GatewayPolicyType;
  }) {
    return this.prisma.gatewayPolicy.count({
      where: {
        organizationId: params.organizationId,
        type: params.type,
      },
    });
  }

  listMatching(params: {
    organizationId: string;
    type: GatewayPolicyType;
    searchQuery?: string;
  }) {
    return this.prisma.gatewayPolicy.findMany({
      where: toPolicyWhere(params),
      select: { id: true, name: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  findById(params: {
    organizationId: string;
    type: GatewayPolicyType;
    id: string;
  }) {
    return this.prisma.gatewayPolicy.findFirst({
      where: {
        organizationId: params.organizationId,
        type: params.type,
        id: params.id,
      },
      select: GATEWAY_POLICY_SELECT,
    });
  }

  findByIds(params: {
    organizationId: string;
    type: GatewayPolicyType;
    ids: string[];
  }) {
    if (params.ids.length === 0) return Promise.resolve([]);
    return this.prisma.gatewayPolicy.findMany({
      where: {
        organizationId: params.organizationId,
        type: params.type,
        id: { in: params.ids },
      },
      select: GATEWAY_POLICY_SELECT,
    });
  }

  async lockOrganizationForPolicyType(
    organizationId: string,
    type: GatewayPolicyType,
  ) {
    await this.prisma
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`gateway_policy:${type}:${organizationId}`}))`;
  }

  create(params: {
    organizationId: string;
    type: GatewayPolicyType;
    name: string;
    config: Prisma.InputJsonValue;
    assignments: GatewayTargetAssignmentInput[];
    createdBy: string | null;
  }) {
    return this.prisma.gatewayPolicy.create({
      data: {
        organizationId: params.organizationId,
        type: params.type,
        name: params.name,
        config: params.config,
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
      select: GATEWAY_POLICY_SELECT,
    });
  }

  async update(params: {
    organizationId: string;
    type: GatewayPolicyType;
    id: string;
    name: string;
    config: Prisma.InputJsonValue;
    expectedUpdatedAt?: Date;
    assignments: GatewayTargetAssignmentInput[];
  }) {
    const result = await this.prisma.gatewayPolicy.updateMany({
      where: {
        id: params.id,
        organizationId: params.organizationId,
        type: params.type,
        ...(params.expectedUpdatedAt !== undefined
          ? { updatedAt: params.expectedUpdatedAt }
          : {}),
      },
      data: {
        name: params.name,
        config: params.config,
        updatedAt: new Date(),
      },
    });
    if (result.count === 0) return null;
    await this.prisma.gatewayPolicyAssignment.deleteMany({
      where: {
        policyId: params.id,
        policyType: params.type,
        organizationId: params.organizationId,
      },
    });
    await this.prisma.gatewayPolicyAssignment.createMany({
      data: params.assignments.map((assignment) => ({
        policyId: params.id,
        policyType: params.type,
        ...toGatewayTargetAssignmentCreateData(
          params.organizationId,
          assignment,
        ),
      })),
    });
    return this.findById({
      organizationId: params.organizationId,
      type: params.type,
      id: params.id,
    });
  }

  async replaceAssignmentsForIds(params: {
    organizationId: string;
    type: GatewayPolicyType;
    ids: string[];
    assignments: GatewayTargetAssignmentInput[];
  }) {
    if (params.ids.length === 0) return [];
    await this.prisma.gatewayPolicyAssignment.deleteMany({
      where: {
        organizationId: params.organizationId,
        policyType: params.type,
        policyId: { in: params.ids },
      },
    });
    await this.prisma.gatewayPolicyAssignment.createMany({
      data: params.ids.flatMap((policyId) =>
        params.assignments.map((assignment) => ({
          policyId,
          policyType: params.type,
          ...toGatewayTargetAssignmentCreateData(
            params.organizationId,
            assignment,
          ),
        })),
      ),
    });
    await this.prisma.gatewayPolicy.updateMany({
      where: {
        organizationId: params.organizationId,
        type: params.type,
        id: { in: params.ids },
      },
      data: { updatedAt: new Date() },
    });
    return this.findByIds({
      organizationId: params.organizationId,
      type: params.type,
      ids: params.ids,
    });
  }

  deleteMany(params: {
    organizationId: string;
    type: GatewayPolicyType;
    ids: string[];
  }) {
    if (params.ids.length === 0) return Promise.resolve({ count: 0 });
    return this.prisma.gatewayPolicy.deleteMany({
      where: {
        organizationId: params.organizationId,
        type: params.type,
        id: { in: params.ids },
      },
    });
  }

  /**
   * Rewrites explicit `previousName:` / `-previousName:` prefixes inside
   * `config->'modelPatterns'` (used by `MODEL_RATE_LIMIT`) and
   * `config->'allowedModels'` (for `MODEL_ACCESS`) when a connection is renamed.
   */
  async renameConnectionInModelPatterns(
    tx: Prisma.TransactionClient,
    params: { organizationId: string; previousName: string; name: string },
  ) {
    const include = `${params.previousName}:`;
    const exclude = `-${include}`;
    for (const field of ["modelPatterns", "allowedModels"] as const) {
      await tx.$executeRaw`
        UPDATE gateway_policies AS p
        SET
          config = jsonb_set(
            p.config,
            ARRAY[${field}::text],
            (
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
              FROM jsonb_array_elements_text(p.config -> ${field}::text) WITH ORDINALITY AS e(pattern, position)
            )
          ),
          updated_at = CURRENT_TIMESTAMP
        WHERE p.organization_id = ${params.organizationId}
          AND jsonb_typeof(p.config -> ${field}::text) = 'array'
          AND EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(p.config -> ${field}::text) AS pat(pattern)
            WHERE lower(left(pat.pattern, char_length(${include}::text))) = lower(${include}::text)
              OR lower(left(pat.pattern, char_length(${exclude}::text))) = lower(${exclude}::text)
          )
      `;
    }
  }
}

function toPolicyWhere(params: {
  organizationId: string;
  type: GatewayPolicyType;
  searchQuery?: string;
}): Prisma.GatewayPolicyWhereInput {
  return {
    organizationId: params.organizationId,
    type: params.type,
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
