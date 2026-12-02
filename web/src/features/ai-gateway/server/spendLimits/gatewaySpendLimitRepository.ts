import type {
  GatewaySpendLimitInterval,
  Prisma,
  PrismaClient,
  Role,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";
import {
  DEFAULT_GATEWAY_SPEND_BUDGET_ALERT_THRESHOLDS,
  type GatewaySpendBudgetAlertThreshold,
} from "@/src/features/ai-gateway/constants/gatewaySpendBudgetAlertThresholds";
import {
  gatewayApiKeyOwnerFilter,
  gatewayApiKeySearch,
  gatewayApiKeyWhere,
} from "@/src/features/ai-gateway/server/apiKey/gatewayApiKeyRepository";
import { GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES } from "./gatewayDefaultSpendLimits";
import type { GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE } from "./gatewayOrganizationSpendLimitScope";
import { GATEWAY_SPEND_LIMIT_DTO_SELECT } from "./gatewaySpendLimitDto";
import { gatewaySpendLimitsNotOwnedBy } from "./gatewaySpendLimitsNotOwnedBy";
import {
  type GatewaySpendLimitScope,
  toScopeColumns,
} from "./gatewaySpendLimitScope";

const GATEWAY_SPEND_LIMIT_SELECT = {
  id: true,
  scope: true,
  apiKeyId: true,
  userId: true,
  groupId: true,
  ...GATEWAY_SPEND_LIMIT_DTO_SELECT,
  countingStartedAt: true,
  ownerUserId: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Defaults and organization limits have no subject; filtering on it lets Postgres use their partial unique index. */
const DEFAULT_SPEND_LIMIT_SUBJECT = {
  apiKeyId: null,
  userId: null,
  groupId: null,
} as const;

const BUDGET_USER_SELECT = {
  select: { id: true, name: true, email: true, image: true },
} as const;

/** The scopes without a subject column, each with at most one limit per organization. */
export type GatewaySubjectlessSpendLimitScope =
  | (typeof GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES)[keyof typeof GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES]
  | typeof GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE;

export type GatewaySpendLimitRecord = Prisma.GatewaySpendLimitGetPayload<{
  select: typeof GATEWAY_SPEND_LIMIT_SELECT;
}>;

export class GatewaySpendLimitRepository {
  constructor(
    private readonly prisma: PrismaClient | Prisma.TransactionClient,
  ) {}

  async hasAny(organizationId: string) {
    const limit = await this.prisma.gatewaySpendLimit.findFirst({
      where: { organizationId },
      select: { id: true },
    });
    return limit !== null;
  }

  list(params: { organizationId: string; scope: GatewaySpendLimitScope }) {
    return this.prisma.gatewaySpendLimit.findMany({
      where: {
        organizationId: params.organizationId,
        ...toScopeColumns(params.scope),
      },
      select: GATEWAY_SPEND_LIMIT_SELECT,
      orderBy: { createdAt: "asc" },
    });
  }

  /** The organization's default limit for keys or users without one of their own. Unbudgeted groups inherit the user default. */
  findDefault(params: {
    organizationId: string;
    scope: GatewaySpendLimitScope["type"];
  }) {
    const defaultTarget = params.scope === "API_KEY" ? "API_KEY" : "USER";
    return this.findSubjectless({
      organizationId: params.organizationId,
      scope: GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES[defaultTarget],
    });
  }

  /** The organization's one limit of a scope without a subject: a default, or its own limit. */
  findSubjectless(params: {
    organizationId: string;
    scope: GatewaySubjectlessSpendLimitScope;
  }) {
    return this.prisma.gatewaySpendLimit.findFirst({
      where: { ...params, ...DEFAULT_SPEND_LIMIT_SUBJECT },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }

  listDefaults(organizationId: string) {
    return this.prisma.gatewaySpendLimit.findMany({
      where: {
        organizationId,
        scope: { in: Object.values(GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES) },
        ...DEFAULT_SPEND_LIMIT_SUBJECT,
      },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }

  /**
   * One page of the organization's gateway keys, its members with one of
   * `memberRoles`, or its groups, each with its spend limit if it has one.
   * Search matches the key name and the name or email of its user, the user's
   * name or email, or the group's display name; with ownerUserId, only that
   * user's keys or own entry are listed. `budget` narrows them by budget state.
   */
  async listSubjectsPage(params: {
    organizationId: string;
    scope: "API_KEY" | "USER" | "GROUP";
    memberRoles: Role[];
    ownerUserId?: string;
    searchQuery?: string;
    userIds?: string[];
    groupIds?: string[];
    budget: SubjectBudgetFilter;
    /** Without a page, all of them. */
    page?: { page: number; limit: number };
  }) {
    const skip = params.page ? params.page.page * params.page.limit : undefined;
    const take = params.page?.limit;
    const limitWhere = {
      organizationId: params.organizationId,
      scope: params.scope,
    } as const;
    // Counts every limit, not just the listed first one, so members see the same answer the reset check gives.
    const notOwnedWhere = {
      ...limitWhere,
      ...(params.ownerUserId !== undefined &&
        gatewaySpendLimitsNotOwnedBy(params.ownerUserId)),
    };

    if (params.scope === "API_KEY") {
      const ownerFilters = gatewayApiKeyOwnerFilter({
        organizationId: params.organizationId,
        userIds: params.userIds,
        groupIds: params.groupIds,
      });
      const where: Prisma.ApiKeyWhereInput = {
        ...gatewayApiKeyWhere(params),
        gatewayAssociation: { isNot: null },
        ...(params.searchQuery && gatewayApiKeySearch(params.searchQuery)),
        ...(ownerFilters.length > 0 && { AND: ownerFilters }),
        ...(params.budget === "with" && { gatewaySpendLimits: { some: {} } }),
        ...(params.budget === "without" && {
          gatewaySpendLimits: { none: {} },
        }),
      };
      const [keys, totalCount] = await Promise.all([
        this.prisma.apiKey.findMany({
          where,
          select: {
            id: true,
            note: true,
            displaySecretKey: true,
            user: BUDGET_USER_SELECT,
            gatewaySpendLimits: {
              where: limitWhere,
              select: GATEWAY_SPEND_LIMIT_SELECT,
              orderBy: { createdAt: "asc" },
              take: 1,
            },
            _count: {
              select: { gatewaySpendLimits: { where: notOwnedWhere } },
            },
          },
          orderBy: [{ note: { sort: "asc", nulls: "last" } }, { id: "asc" }],
          skip,
          take,
        }),
        this.prisma.apiKey.count({ where }),
      ]);
      return {
        totalCount,
        rows: keys.map((key) => ({
          subjectId: key.id,
          name: key.note ?? key.displaySecretKey,
          user: key.user,
          memberCount: undefined,
          limit: key.gatewaySpendLimits[0] ?? null,
          memberDefaultLimit: null as GatewaySpendLimitRecord | null,
          limitsNotOwnedCount: key._count.gatewaySpendLimits,
        })),
      };
    }

    const search = params.searchQuery
      ? ({
          contains: escapeSqlLikePattern(params.searchQuery),
          mode: "insensitive",
        } as const)
      : undefined;

    if (params.scope === "GROUP") {
      const groupBudgetWhere = toGroupBudgetWhere(
        params.organizationId,
        params.budget,
      );
      const where: Prisma.GroupWhereInput = {
        orgId: params.organizationId,
        ...(search && { displayName: search }),
        ...(groupBudgetWhere ? { AND: [groupBudgetWhere] } : {}),
      };
      const [groups, totalCount] = await Promise.all([
        this.prisma.group.findMany({
          where,
          select: {
            id: true,
            displayName: true,
            gatewaySpendLimits: {
              where: {
                organizationId: params.organizationId,
                scope: { in: ["GROUP", "GROUP_MEMBER_DEFAULT"] },
              },
              select: GATEWAY_SPEND_LIMIT_SELECT,
              orderBy: { createdAt: "asc" },
            },
            _count: {
              select: {
                members: true,
                gatewaySpendLimits: { where: notOwnedWhere },
              },
            },
          },
          orderBy: [{ displayName: "asc" }, { id: "asc" }],
          skip,
          take,
        }),
        this.prisma.group.count({ where }),
      ]);
      return {
        totalCount,
        rows: groups.map((group) => ({
          subjectId: group.id,
          name: group.displayName,
          user: null,
          memberCount: group._count.members,
          limit:
            group.gatewaySpendLimits.find(
              (candidate) => candidate.scope === "GROUP",
            ) ?? null,
          memberDefaultLimit:
            group.gatewaySpendLimits.find(
              (candidate) => candidate.scope === "GROUP_MEMBER_DEFAULT",
            ) ?? null,
          limitsNotOwnedCount: group._count.gatewaySpendLimits,
        })),
      };
    }

    const userLimitWhere = {
      organizationId: params.organizationId,
      scope: "USER" as const,
    };
    const userBudgetWhere = toUserBudgetWhere({
      organizationId: params.organizationId,
      budget: params.budget,
      limitWhere: userLimitWhere,
    });
    const userAndFilters: Prisma.OrganizationMembershipWhereInput[] = [];
    if (userBudgetWhere) userAndFilters.push(userBudgetWhere);
    if (params.groupIds && params.groupIds.length > 0) {
      userAndFilters.push({
        groupMemberships: {
          some: {
            groupId: { in: params.groupIds },
            group: { orgId: params.organizationId },
          },
        },
      });
    }
    const where: Prisma.OrganizationMembershipWhereInput = {
      orgId: params.organizationId,
      role: { in: params.memberRoles },
      ...(params.ownerUserId !== undefined && { userId: params.ownerUserId }),
      user: {
        email: { not: null },
        ...(search && { OR: [{ name: search }, { email: search }] }),
      },
      ...(userAndFilters.length > 0 && { AND: userAndFilters }),
    };
    const [memberships, totalCount] = await Promise.all([
      this.prisma.organizationMembership.findMany({
        where,
        select: {
          user: {
            select: {
              ...BUDGET_USER_SELECT.select,
              gatewaySpendLimits: {
                where: limitWhere,
                select: GATEWAY_SPEND_LIMIT_SELECT,
                orderBy: { createdAt: "asc" },
                take: 1,
              },
              _count: {
                select: { gatewaySpendLimits: { where: notOwnedWhere } },
              },
            },
          },
        },
        orderBy: [
          { user: { name: { sort: "asc", nulls: "last" } } },
          { userId: "asc" },
        ],
        skip,
        take,
      }),
      this.prisma.organizationMembership.count({ where }),
    ]);
    return {
      totalCount,
      rows: memberships.map(
        ({ user: { gatewaySpendLimits, _count, ...user } }) => ({
          subjectId: user.id,
          name: user.name || (user.email ?? user.id),
          user,
          memberCount: undefined,
          limit: gatewaySpendLimits[0] ?? null,
          memberDefaultLimit: null as GatewaySpendLimitRecord | null,
          limitsNotOwnedCount: _count.gatewaySpendLimits,
        }),
      ),
    };
  }

  /** All group spend limits (`GROUP` and/or `GROUP_MEMBER_DEFAULT`) for any of `userIds` in the organization. */
  async listGroupLimitsForUsers(params: {
    organizationId: string;
    userIds: string[];
    scopes?: ("GROUP" | "GROUP_MEMBER_DEFAULT")[];
  }) {
    if (params.userIds.length === 0) return [];
    const scopes = params.scopes ?? ["GROUP", "GROUP_MEMBER_DEFAULT"];
    const memberships = await this.prisma.groupMembership.findMany({
      where: {
        organizationMembership: {
          orgId: params.organizationId,
          userId: { in: params.userIds },
        },
        group: {
          orgId: params.organizationId,
          gatewaySpendLimits: {
            some: {
              organizationId: params.organizationId,
              scope: { in: scopes },
            },
          },
        },
      },
      select: {
        organizationMembership: { select: { userId: true } },
        group: {
          select: {
            id: true,
            displayName: true,
            gatewaySpendLimits: {
              where: {
                organizationId: params.organizationId,
                scope: { in: scopes },
              },
              select: GATEWAY_SPEND_LIMIT_SELECT,
              orderBy: { interval: "asc" },
            },
          },
        },
      },
    });
    return memberships.flatMap((membership) =>
      membership.group.gatewaySpendLimits.map((limit) => ({
        userId: membership.organizationMembership.userId,
        group: {
          id: membership.group.id,
          displayName: membership.group.displayName,
        },
        limit,
      })),
    );
  }

  /** Searchable group or user options for AI Gateway table dropdown filters. */
  async searchFilterOptions(params: {
    organizationId: string;
    memberRoles: Role[];
    kind: "groups" | "users";
    searchQuery?: string;
    limit: number;
  }) {
    const search = params.searchQuery
      ? ({
          contains: escapeSqlLikePattern(params.searchQuery),
          mode: "insensitive",
        } as const)
      : undefined;

    if (params.kind === "groups") {
      const groups = await this.prisma.group.findMany({
        where: {
          orgId: params.organizationId,
          ...(search && { displayName: search }),
        },
        select: {
          id: true,
          displayName: true,
          _count: { select: { members: true } },
        },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
        take: params.limit,
      });
      return groups.map((group) => ({
        value: group.id,
        label: group.displayName,
        secondaryLabel: `${group._count.members} ${group._count.members === 1 ? "member" : "members"}`,
      }));
    }

    const memberships = await this.prisma.organizationMembership.findMany({
      where: {
        orgId: params.organizationId,
        role: { in: params.memberRoles },
        user: {
          email: { not: null },
          ...(search && { OR: [{ name: search }, { email: search }] }),
        },
      },
      select: {
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: [
        { user: { name: { sort: "asc", nulls: "last" } } },
        { userId: "asc" },
      ],
      take: params.limit,
    });
    return memberships.map(({ user }) => ({
      value: user.id,
      label: user.name || (user.email ?? user.id),
      secondaryLabel: user.name && user.email ? user.email : undefined,
    }));
  }

  /** Distinct member user IDs belonging to any of `groupIds` in the organization. */
  async listMemberUserIdsForGroups(params: {
    organizationId: string;
    groupIds: string[];
  }) {
    if (params.groupIds.length === 0) return [];
    const memberships = await this.prisma.groupMembership.findMany({
      where: {
        groupId: { in: params.groupIds },
        group: { orgId: params.organizationId },
        organizationMembership: { orgId: params.organizationId },
      },
      select: {
        organizationMembership: { select: { userId: true } },
      },
    });
    return [
      ...new Set(
        memberships.map(
          (membership) => membership.organizationMembership.userId,
        ),
      ),
    ];
  }

  /** Each key's first limit, for keys in the organization and, with ownerUserId, owned by that user. */
  async listFirstForApiKeys(params: {
    organizationId: string;
    ownerUserId?: string;
    apiKeyIds: string[];
  }) {
    if (params.apiKeyIds.length === 0) return [];
    return this.prisma.gatewaySpendLimit.findMany({
      where: {
        organizationId: params.organizationId,
        apiKeyId: { in: params.apiKeyIds },
        ...(params.ownerUserId !== undefined && {
          apiKey: { userId: params.ownerUserId },
        }),
      },
      select: GATEWAY_SPEND_LIMIT_SELECT,
      orderBy: { createdAt: "asc" },
      distinct: ["apiKeyId"],
    });
  }

  create({
    scope,
    alertThresholds = [...DEFAULT_GATEWAY_SPEND_BUDGET_ALERT_THRESHOLDS],
    ...params
  }: {
    organizationId: string;
    scope: GatewaySpendLimitScope;
    interval: GatewaySpendLimitInterval;
    limitUsd: number;
    alertThresholds?: GatewaySpendBudgetAlertThreshold[];
    countingStartedAt: Date;
    ownerUserId: string | null;
  }) {
    return this.prisma.gatewaySpendLimit.create({
      data: { ...params, alertThresholds, ...toScopeColumns(scope) },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }

  createSubjectless(data: {
    organizationId: string;
    scope: GatewaySubjectlessSpendLimitScope;
    interval: GatewaySpendLimitInterval;
    limitUsd: number;
    alertThresholds?: GatewaySpendBudgetAlertThreshold[];
    countingStartedAt: Date;
    ownerUserId: string;
  }) {
    return this.prisma.gatewaySpendLimit.create({
      data: {
        ...data,
        alertThresholds: data.alertThresholds ?? [
          ...DEFAULT_GATEWAY_SPEND_BUDGET_ALERT_THRESHOLDS,
        ],
      },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }

  /**
   * A new amount can be reached again in the same window, so its alerts are
   * cleared. Changing only alert thresholds keeps existing alerts so already
   * sent ones are not repeated. Run it in a transaction so writes land together.
   */
  async updateLimit(params: {
    id: string;
    limitUsd: number;
    alertThresholds: GatewaySpendBudgetAlertThreshold[];
    clearAlerts: boolean;
    userId: string;
  }) {
    if (params.clearAlerts) {
      await this.prisma.gatewaySpendLimitAlert.deleteMany({
        where: { spendLimitId: params.id },
      });
    }
    return this.prisma.gatewaySpendLimit.update({
      where: { id: params.id },
      data: {
        limitUsd: params.limitUsd,
        alertThresholds: params.alertThresholds,
        ownerUserId: params.userId,
      },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }

  /** Locks the scope's own limits in deterministic order so concurrent resets serialize monotonically. */
  async listForUpdate(params: {
    organizationId: string;
    scope: GatewaySpendLimitScope;
  }) {
    switch (params.scope.type) {
      case "API_KEY":
        await this.prisma.$queryRaw`
          SELECT "id"
          FROM "gateway_spend_limits"
          WHERE "organization_id" = ${params.organizationId}
            AND "scope" = 'API_KEY'::"GatewaySpendLimitScope"
            AND "api_key_id" = ${params.scope.apiKeyId}
          ORDER BY "id" ASC
          FOR UPDATE
        `;
        break;
      case "USER":
        await this.prisma.$queryRaw`
          SELECT "id"
          FROM "gateway_spend_limits"
          WHERE "organization_id" = ${params.organizationId}
            AND "scope" = 'USER'::"GatewaySpendLimitScope"
            AND "user_id" = ${params.scope.userId}
          ORDER BY "id" ASC
          FOR UPDATE
        `;
        break;
      case "GROUP":
        await this.prisma.$queryRaw`
          SELECT "id"
          FROM "gateway_spend_limits"
          WHERE "organization_id" = ${params.organizationId}
            AND "scope" = 'GROUP'::"GatewaySpendLimitScope"
            AND "group_id" = ${params.scope.groupId}
          ORDER BY "id" ASC
          FOR UPDATE
        `;
        break;
      case "GROUP_MEMBER_DEFAULT":
        await this.prisma.$queryRaw`
          SELECT "id"
          FROM "gateway_spend_limits"
          WHERE "organization_id" = ${params.organizationId}
            AND "scope" = 'GROUP_MEMBER_DEFAULT'::"GatewaySpendLimitScope"
            AND "group_id" = ${params.scope.groupId}
          ORDER BY "id" ASC
          FOR UPDATE
        `;
        break;
    }
    return this.list(params);
  }

  resetCountingStartedAt(params: { id: string; countingStartedAt: Date }) {
    return this.prisma.gatewaySpendLimit.update({
      where: { id: params.id },
      data: { countingStartedAt: params.countingStartedAt },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }

  delete(params: { id: string }) {
    return this.prisma.gatewaySpendLimit.delete({
      where: { id: params.id },
      select: GATEWAY_SPEND_LIMIT_SELECT,
    });
  }
}

type SubjectBudgetFilter =
  | "any"
  | "with"
  | "without"
  | "inherited"
  | "unbudgeted"
  | "withEffective"
  | "withGroupTotal";

function toGroupBudgetWhere(
  organizationId: string,
  budget: SubjectBudgetFilter,
): Prisma.GroupWhereInput | null {
  const anyGroupLimit = {
    organizationId,
    scope: { in: ["GROUP" as const, "GROUP_MEMBER_DEFAULT" as const] },
  };
  const totalLimit = { organizationId, scope: "GROUP" as const };
  const memberDefaultLimit = {
    organizationId,
    scope: "GROUP_MEMBER_DEFAULT" as const,
  };

  switch (budget) {
    case "any":
      return null;
    case "with":
      return { gatewaySpendLimits: { some: anyGroupLimit } };
    case "without":
      return { gatewaySpendLimits: { none: memberDefaultLimit } };
    case "unbudgeted":
      return { gatewaySpendLimits: { none: anyGroupLimit } };
    case "withGroupTotal":
      return { gatewaySpendLimits: { some: totalLimit } };
    case "inherited":
    case "withEffective":
      return null;
  }
}

function toUserBudgetWhere(params: {
  organizationId: string;
  budget: SubjectBudgetFilter;
  limitWhere: { organizationId: string; scope: "USER" };
}): Prisma.OrganizationMembershipWhereInput | null {
  const groupLimitWhere = {
    organizationId: params.organizationId,
    scope: "GROUP_MEMBER_DEFAULT" as const,
  };
  const hasGroupLimit: Prisma.OrganizationMembershipWhereInput = {
    groupMemberships: {
      some: {
        group: {
          orgId: params.organizationId,
          gatewaySpendLimits: { some: groupLimitWhere },
        },
      },
    },
  };
  const noGroupLimit: Prisma.OrganizationMembershipWhereInput = {
    groupMemberships: {
      none: {
        group: {
          orgId: params.organizationId,
          gatewaySpendLimits: { some: groupLimitWhere },
        },
      },
    },
  };

  switch (params.budget) {
    case "any":
    case "withGroupTotal":
      return null;
    case "with":
      return { user: { gatewaySpendLimits: { some: params.limitWhere } } };
    case "without":
      return { user: { gatewaySpendLimits: { none: params.limitWhere } } };
    case "inherited":
      return {
        user: { gatewaySpendLimits: { none: params.limitWhere } },
        ...hasGroupLimit,
      };
    case "unbudgeted":
      return {
        user: { gatewaySpendLimits: { none: params.limitWhere } },
        ...noGroupLimit,
      };
    case "withEffective":
      return {
        OR: [
          { user: { gatewaySpendLimits: { some: params.limitWhere } } },
          hasGroupLimit,
        ],
      };
  }
}
