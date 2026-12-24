import type { PrismaClient } from "@langfuse/shared/src/db";
import { orgBoundApiKeyScopes } from "@langfuse/shared/src/server/auth/apiKeys";

import {
  getKeyOwnerFilter,
  type GatewayUsageScope,
} from "@/src/features/ai-gateway/server/gatewayUsageScope";

type LabelUser = { id: string; name: string | null; email: string | null };

/**
 * Names for the IDs gateway analytics group by: gateway keys and the users
 * traffic is attributed to (organization members and key owners).
 */
export class GatewayAnalyticsLabelsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Plain organization keys can also call the gateway but are not gateway
   * keys, so they are never named.
   * With an `ownUsage` scope, only that user and the keys bound to them are named.
   * Organization groups are included only for managers of orgs with groups entitlement.
   */
  async getLabels(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    includeGroups?: boolean;
  }) {
    const ownerUserId = getKeyOwnerFilter(params.usageScope);
    const ownedBy = ownerUserId !== undefined && { userId: ownerUserId };
    const shouldLoadGroups =
      ownerUserId === undefined && Boolean(params.includeGroups);
    const [keys, memberships, groups] = await Promise.all([
      this.prisma.apiKey.findMany({
        where: {
          orgId: params.organizationId,
          scope: { in: orgBoundApiKeyScopes },
          isInAppAgentKey: false,
          gatewayAssociation: { isNot: null },
          ...ownedBy,
        },
        select: {
          id: true,
          note: true,
          displaySecretKey: true,
          user: { select: { id: true, name: true, email: true } },
        },
      }),
      this.prisma.organizationMembership.findMany({
        where: { orgId: params.organizationId, ...ownedBy },
        select: { user: { select: { id: true, name: true, email: true } } },
      }),
      shouldLoadGroups
        ? this.prisma.group.findMany({
            where: { orgId: params.organizationId },
            select: { id: true, displayName: true },
            orderBy: [{ displayName: "asc" }, { id: "asc" }],
          })
        : Promise.resolve([]),
    ]);

    const users = new Map<string, LabelUser>();
    for (const { user } of memberships) users.set(user.id, user);
    for (const apiKey of keys) {
      if (apiKey.user) users.set(apiKey.user.id, apiKey.user);
    }

    return {
      apiKeys: keys.map((apiKey) => ({
        id: apiKey.id,
        name: apiKey.note,
        detail: apiKey.displaySecretKey,
        ownerUserId: apiKey.user?.id ?? null,
      })),
      users: [...users.values()].map((user) => ({
        id: user.id,
        name: user.name,
        detail: user.email,
      })),
      groups: groups.map((group) => ({
        id: group.id,
        name: group.displayName,
        detail: null,
      })),
    };
  }
}
