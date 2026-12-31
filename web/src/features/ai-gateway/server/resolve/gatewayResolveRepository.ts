import type {
  GatewayProvider,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { orgBoundApiKeyScopes } from "@langfuse/shared/src/server/auth/apiKeys";

import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import {
  getGatewayResource,
  isOAuthServerEnabled,
  OAUTH_GRANT_KEY_PREFIX,
} from "@/src/features/oauth/server/utils";
import { GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES } from "@/src/features/ai-gateway/server/spendLimits/gatewayDefaultSpendLimits";
import { GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE } from "@/src/features/ai-gateway/server/spendLimits/gatewayOrganizationSpendLimitScope";

const userSelect = {
  name: true,
  email: true,
  createdAt: true,
  // Across the user's organizations; the caller keeps the key's.
  gatewaySpendLimits: {
    orderBy: { interval: "asc" },
    select: {
      id: true,
      organizationId: true,
      scope: true,
      interval: true,
      limitUsd: true,
      alertThresholds: true,
      countingStartedAt: true,
    },
  },
} satisfies Prisma.UserSelect;

/** organizationSelect reads what a resolve needs from the caller's organization, whichever credential identified it. */
const organizationSelect = (providers: GatewayProvider[]) =>
  ({
    cloudConfig: true,
    // The defaults apply to the key or its user when they have no limit
    // of their own; the organization's limit applies to every key. The
    // null subjects match the partial index of these, so this reads at
    // most three rows however many limits the org has.
    gatewaySpendLimits: {
      where: {
        scope: {
          in: [
            ...Object.values(GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES),
            GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE,
          ],
        },
        apiKeyId: null,
        userId: null,
        groupId: null,
      },
      select: {
        id: true,
        scope: true,
        interval: true,
        limitUsd: true,
        alertThresholds: true,
        countingStartedAt: true,
      },
    },
    gatewayConfig: {
      select: {
        defaultIngestionProjectId: true,
        ingestionMode: true,
        defaultIngestionProject: {
          select: { id: true, orgId: true, deletedAt: true },
        },
      },
    },
    gatewayAiConnections: {
      where: {
        provider: { in: providers },
        status: "ENABLED",
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        provider: true,
        encryptedCredential: true,
        externalId: true,
        config: true,
        baseURL: true,
        extraHeaders: true,
      },
    },
  }) satisfies Prisma.OrganizationSelect;

export class GatewayResolveRepository {
  constructor(private readonly prisma: PrismaClient) {}

  resolveContext(params: {
    fastHashedSecretKey: string;
    providers: GatewayProvider[];
  }) {
    const now = new Date();
    return this.prisma.apiKey.findFirst({
      relationLoadStrategy: "join",
      where: {
        fastHashedSecretKey: params.fastHashedSecretKey,
        scope: { in: orgBoundApiKeyScopes },
        orgId: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        id: true,
        orgId: true,
        scope: true,
        userId: true,
        expiresAt: true,
        note: true,
        createdAt: true,
        user: { select: userSelect },
        gatewayAssociation: { select: { metadata: true, allowedModels: true } },
        gatewaySpendLimits: {
          orderBy: { interval: "asc" },
          select: {
            id: true,
            scope: true,
            interval: true,
            limitUsd: true,
            alertThresholds: true,
            countingStartedAt: true,
          },
        },
        organization: { select: organizationSelect(params.providers) },
      },
    });
  }

  /**
   * resolveOAuthContext finds the OAuth access token with this hash and
   * returns it in the shape of a user's organization key, or null unless the
   * OAuth server is on, the token and its grant are live, and it was issued
   * for the gateway with the gateway scope. The id stands in for an API key id: it is stable for the
   * grant, so rate limits follow the connection rather than each token.
   */
  async resolveOAuthContext(params: {
    fastHashedSecretKey: string;
    providers: GatewayProvider[];
  }) {
    if (!isOAuthServerEnabled()) return null;
    const now = new Date();
    const token = await this.prisma.oAuthToken.findFirst({
      where: {
        id: params.fastHashedSecretKey,
        type: "ACCESS",
        resource: getGatewayResource(),
        scopes: { has: GATEWAY_SCOPE },
        expiresAt: { gt: now },
        grant: { expiresAt: { gt: now } },
      },
      select: {
        expiresAt: true,
        grant: {
          select: {
            id: true,
            createdAt: true,
            client: { select: { name: true } },
            organizationMembership: {
              select: {
                orgId: true,
                userId: true,
                user: { select: userSelect },
                organization: { select: organizationSelect(params.providers) },
              },
            },
          },
        },
      },
    });
    if (!token) return null;
    const { grant } = token;
    const { orgId, userId, user, organization } = grant.organizationMembership;
    return {
      id: `${OAUTH_GRANT_KEY_PREFIX}${grant.id}`,
      orgId,
      userId,
      expiresAt: token.expiresAt,
      note: `${grant.client.name} (OAuth)`,
      createdAt: grant.createdAt,
      user,
      organization,
      // It acts as its user: no key metadata, key model patterns or key
      // budget apply, only the user's and organization's.
      gatewayAssociation: null,
      gatewaySpendLimits: [],
    };
  }

  /** isOAuthTokenUsable reports whether a cached OAuth context may still be used: the OAuth server is on and the token row still exists. */
  async isOAuthTokenUsable(fastHashedSecretKey: string): Promise<boolean> {
    if (!isOAuthServerEnabled()) return false;
    const token = await this.prisma.oAuthToken.findUnique({
      where: { id: fastHashedSecretKey },
      select: { id: true },
    });
    return token !== null;
  }

  findVirtualModelsForOrganization(organizationId: string) {
    return this.prisma.gatewayVirtualModel.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      // Fetch one extra row to detect if the org ever exceeds the cap so we
      // never cache a truncated set as complete.
      take: GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION + 1,
      select: {
        id: true,
        slug: true,
        steps: true,
      },
    });
  }

  findVirtualModelBySlug(params: { organizationId: string; slug: string }) {
    return this.prisma.gatewayVirtualModel.findUnique({
      where: {
        organizationId_slug: {
          organizationId: params.organizationId,
          slug: params.slug,
        },
      },
      select: {
        id: true,
        slug: true,
        steps: true,
      },
    });
  }
}
