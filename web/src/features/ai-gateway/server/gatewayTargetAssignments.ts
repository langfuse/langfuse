import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";

import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { gatewayApiKeyWhere } from "@/src/features/ai-gateway/server/apiKey/gatewayApiKeyRepository";
import type {
  GatewayTargetAssignment,
  GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import { assertUnreachable } from "@/src/utils/types";

export const GATEWAY_TARGET_ASSIGNMENT_SELECT = {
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
} as const;

type GatewayTargetAssignmentRecord = {
  id: string;
  scope: "ORGANIZATION" | "GROUP" | "USER" | "API_KEY";
  apiKeyId: string | null;
  userId: string | null;
  groupId: string | null;
  apiKey: {
    id: string;
    note: string | null;
    displaySecretKey: string;
    userId: string | null;
  } | null;
  user: {
    id: string;
    name: string | null;
    email: string | null;
  } | null;
  group: {
    id: string;
    displayName: string;
  } | null;
};

/** Maps stored target assignments to viewer-safe DTO rows. */
export function mapGatewayTargetAssignments(
  assignments: readonly GatewayTargetAssignmentRecord[],
  viewer: { canManageGateway: boolean; userId: string },
  everyoneLabel: string,
): GatewayTargetAssignment[] {
  return assignments.map((assignment): GatewayTargetAssignment => {
    switch (assignment.scope) {
      case "ORGANIZATION":
        return {
          id: assignment.id,
          scope: "ORGANIZATION",
          label: everyoneLabel,
        };
      case "GROUP":
        return {
          id: assignment.id,
          scope: "GROUP",
          groupId: viewer.canManageGateway ? assignment.groupId : null,
          label: viewer.canManageGateway
            ? (assignment.group?.displayName ?? "Group")
            : null,
        };
      case "USER": {
        const canSeeUser =
          viewer.canManageGateway || assignment.userId === viewer.userId;
        return {
          id: assignment.id,
          scope: "USER",
          userId: canSeeUser ? assignment.userId : null,
          label: canSeeUser
            ? (assignment.user?.name ??
              assignment.user?.email ??
              assignment.userId)
            : null,
          email: canSeeUser ? (assignment.user?.email ?? null) : null,
        };
      }
      case "API_KEY": {
        const canSeeKey =
          viewer.canManageGateway ||
          assignment.apiKey?.userId === viewer.userId;
        return {
          id: assignment.id,
          scope: "API_KEY",
          apiKeyId: canSeeKey ? assignment.apiKeyId : null,
          label: canSeeKey
            ? (assignment.apiKey?.note ??
              assignment.apiKey?.displaySecretKey ??
              assignment.apiKeyId)
            : null,
        };
      }
      default:
        return assertUnreachable(assignment.scope);
    }
  });
}

/** Rejects GROUP target assignments when the organization lacks the groups entitlement. */
export function requireGroupsEntitlementIfAssigned(params: {
  sessionUser: Parameters<typeof throwIfNoEntitlement>[0]["sessionUser"];
  orgId: string;
  assignments: readonly { scope: string }[];
}) {
  if (params.assignments.some((assignment) => assignment.scope === "GROUP")) {
    throwIfNoEntitlement({
      entitlement: GATEWAY_GROUPS_ENTITLEMENT,
      sessionUser: params.sessionUser,
      orgId: params.orgId,
    });
  }
}

export function buildGatewayTargetAssignmentMatchWhere(params: {
  organizationId: string;
  apiKeyId?: string | null;
  userId: string | null;
  includeGroups?: boolean;
}) {
  const includeGroups = params.includeGroups ?? true;
  return {
    OR: [
      { scope: "ORGANIZATION" as const },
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
  };
}

/**
 * Deduplicates target assignments, enforces Everyone mutual exclusivity, and
 * validates newly added API key / user / group targets belong to `organizationId`.
 */
export async function normalizeAndValidateGatewayTargetAssignments(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: {
    organizationId: string;
    assignments: readonly GatewayTargetAssignmentInput[];
    emptyMessage: string;
    existingAssignments?: readonly {
      apiKeyId: string | null;
      userId: string | null;
      groupId: string | null;
    }[];
    existing?: {
      existingApiKeyIds: ReadonlySet<string>;
      existingUserIds: ReadonlySet<string>;
      existingGroupIds: ReadonlySet<string>;
    };
  },
): Promise<GatewayTargetAssignmentInput[]> {
  const deduped = deduplicateGatewayTargetAssignments(params.assignments);
  if (deduped.length === 0) {
    throw new InvalidRequestError(params.emptyMessage);
  }
  const hasOrgScope = deduped.some((a) => a.scope === "ORGANIZATION");
  if (hasOrgScope && deduped.length > 1) {
    throw new InvalidRequestError(
      "Everyone cannot be combined with specific groups, users, or API keys",
    );
  }
  if (hasOrgScope) return [{ scope: "ORGANIZATION" }];

  const existing = params.existingAssignments
    ? {
        existingApiKeyIds: new Set(
          params.existingAssignments.flatMap((a) =>
            a.apiKeyId ? [a.apiKeyId] : [],
          ),
        ),
        existingUserIds: new Set(
          params.existingAssignments.flatMap((a) =>
            a.userId ? [a.userId] : [],
          ),
        ),
        existingGroupIds: new Set(
          params.existingAssignments.flatMap((a) =>
            a.groupId ? [a.groupId] : [],
          ),
        ),
      }
    : params.existing;

  // Only validate targets being newly added; existing assignments stay editable even if a member was removed.
  const apiKeyIds = deduped.flatMap((a) =>
    a.scope === "API_KEY" && !existing?.existingApiKeyIds.has(a.apiKeyId)
      ? [a.apiKeyId]
      : [],
  );
  const userIds = deduped.flatMap((a) =>
    a.scope === "USER" && !existing?.existingUserIds.has(a.userId)
      ? [a.userId]
      : [],
  );
  const groupIds = deduped.flatMap((a) =>
    a.scope === "GROUP" && !existing?.existingGroupIds.has(a.groupId)
      ? [a.groupId]
      : [],
  );
  if (apiKeyIds.length === 0 && userIds.length === 0 && groupIds.length === 0) {
    return deduped;
  }

  const valid = await findValidGatewayTargetIds(prisma, {
    organizationId: params.organizationId,
    apiKeyIds,
    userIds,
    groupIds,
  });
  if (apiKeyIds.some((id) => !valid.apiKeyIds.has(id))) {
    throw new LangfuseNotFoundError("Selected gateway key not found");
  }
  if (userIds.some((id) => !valid.userIds.has(id))) {
    throw new LangfuseNotFoundError("Selected organization member not found");
  }
  if (groupIds.some((id) => !valid.groupIds.has(id))) {
    throw new LangfuseNotFoundError("Selected group not found");
  }
  return deduped;
}

export function toGatewayTargetAssignmentCreateData(
  organizationId: string,
  assignment: GatewayTargetAssignmentInput,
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
    default:
      return assertUnreachable(assignment);
  }
}

async function findValidGatewayTargetIds(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: {
    organizationId: string;
    apiKeyIds: string[];
    userIds: string[];
    groupIds: string[];
  },
) {
  const [apiKeys, memberships, groups] = await Promise.all([
    params.apiKeyIds.length > 0
      ? prisma.apiKey.findMany({
          where: {
            ...gatewayApiKeyWhere({ organizationId: params.organizationId }),
            gatewayAssociation: { isNot: null },
            id: { in: params.apiKeyIds },
          },
          select: { id: true },
        })
      : Promise.resolve([]),
    params.userIds.length > 0
      ? prisma.organizationMembership.findMany({
          where: {
            orgId: params.organizationId,
            userId: { in: params.userIds },
          },
          select: { userId: true },
        })
      : Promise.resolve([]),
    params.groupIds.length > 0
      ? prisma.group.findMany({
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

function deduplicateGatewayTargetAssignments(
  assignments: readonly GatewayTargetAssignmentInput[],
): GatewayTargetAssignmentInput[] {
  const seen = new Set<string>();
  const result: GatewayTargetAssignmentInput[] = [];
  for (const assignment of assignments) {
    const key = gatewayTargetAssignmentKey(assignment);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(assignment);
  }
  return result;
}

function gatewayTargetAssignmentKey(
  assignment: GatewayTargetAssignmentInput,
): string {
  switch (assignment.scope) {
    case "ORGANIZATION":
      return "ORGANIZATION";
    case "API_KEY":
      return `API_KEY:${assignment.apiKeyId}`;
    case "USER":
      return `USER:${assignment.userId}`;
    case "GROUP":
      return `GROUP:${assignment.groupId}`;
    default:
      return assertUnreachable(assignment);
  }
}
