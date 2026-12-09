import type { GatewayProvider, PrismaClient } from "@langfuse/shared/src/db";
import { orgBoundApiKeyScopes } from "@langfuse/shared/src/server/auth/apiKeys";

import { GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES } from "@/src/features/ai-gateway/server/spendLimits/gatewayDefaultSpendLimits";
import { GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE } from "@/src/features/ai-gateway/server/spendLimits/gatewayOrganizationSpendLimitScope";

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
        user: {
          select: {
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
          },
        },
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
        organization: {
          select: {
            cloudConfig: true,
            cloudFreeTierUsageThresholdState: true,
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
                provider: { in: params.providers },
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
          },
        },
      },
    });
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
