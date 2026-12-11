import type {
  GatewayProvider,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { orgBoundApiKeyScopes } from "@langfuse/shared/src/server/auth/apiKeys";

import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import { getGatewayResource } from "@/src/features/oauth/server/config";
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
   * token is live, was issued for the gateway with the gateway scope, and its
   * grant still stands. The id stands in for an API key id: it is stable for
   * the grant, so rate limits follow the connection rather than each token.
   */
  async resolveOAuthContext(params: {
    fastHashedSecretKey: string;
    providers: GatewayProvider[];
  }) {
    const now = new Date();
    // Access tokens are stored under the same salted hash the gateway sends.
    const token = await this.prisma.oidcProviderRecord.findFirst({
      where: {
        model: "AccessToken",
        id: params.fastHashedSecretKey,
        expiresAt: { gt: now },
      },
      select: { payload: true, grantId: true, expiresAt: true },
    });
    const payload = token?.payload as
      | { aud?: unknown; scope?: unknown; accountId?: unknown }
      | undefined;
    if (
      !token?.grantId ||
      payload?.aud !== getGatewayResource() ||
      typeof payload.scope !== "string" ||
      !payload.scope.split(" ").includes(GATEWAY_SCOPE) ||
      typeof payload.accountId !== "string"
    ) {
      return null;
    }
    const [grant, binding] = await Promise.all([
      this.prisma.oidcProviderRecord.findFirst({
        where: {
          model: "Grant",
          id: token.grantId,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          select: {
              select: {
              },
            },
          },
        },
        select: { id: true },
      }),
      this.prisma.oAuthGrantOrganization.findUnique({
        where: { grantId: token.grantId },
        select: { orgId: true, userId: true, clientId: true, createdAt: true },
      }),
    ]);
    if (!grant || !binding || binding.userId !== payload.accountId) {
      return null;
    }
    const [user, organization, application] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: binding.userId },
        select: userSelect,
      }),
      this.prisma.organization.findUnique({
        where: { id: binding.orgId },
        select: organizationSelect(params.providers),
      }),
      this.prisma.oAuthApplication.findUnique({
        where: { clientId: binding.clientId },
        select: { name: true },
      }),
    ]);
    if (!user || !organization) return null;
      },
    });
    return {
      id: `oauth-grant:${token.grantId}`,
      orgId: binding.orgId,
      userId: binding.userId,
      expiresAt: token.expiresAt,
      note: application ? `${application.name} (OAuth)` : "OAuth application",
      createdAt: binding.createdAt,
      user,
      organization,
    };
  }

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
