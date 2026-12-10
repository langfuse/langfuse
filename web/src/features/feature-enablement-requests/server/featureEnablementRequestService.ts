import {
  ForbiddenError,
  InvalidRequestError,
  type PrismaClient,
  Role,
  SystemRole,
} from "@langfuse/shared";
import {
  logger,
  redis,
  sendFeatureEnablementRequestEmail,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import {
  requireGatewayInvoke,
  requireGatewayRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import {
  type RequestableFeature,
  requestableFeatures,
} from "@/src/features/feature-enablement-requests/features";
import { captureFeatureEnablementRequested } from "@/src/features/feature-enablement-requests/server/featureEnablementRequestEvents";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import type { AuthedSession } from "@/src/server/api/trpc";

const REQUEST_DEBOUNCE_SECONDS = 60 * 60 * 24;

export type FeatureEnablementRequestStatus =
  | "sent"
  | "already_requested"
  | "no_admins"
  | "email_unavailable";

/**
 * Emails an organization's owners and admins asking them to enable or set up a
 * feature. At most one request per feature and organization per day.
 */
export class FeatureEnablementRequestService {
  constructor(private readonly prisma: PrismaClient) {}

  async requestFromAdmins(params: {
    session: AuthedSession;
    orgId: string;
    orgName: string | undefined;
    featureKey: RequestableFeature;
  }): Promise<{ status: FeatureEnablementRequestStatus }> {
    await this.assertCanRequestFeature(params);

    const status = await this.notifyAdmins(params);

    captureFeatureEnablementRequested(params.session.user.id, {
      orgId: params.orgId,
      feature: params.featureKey,
      status,
      isEmailSent: status === "sent",
    });

    return { status };
  }

  private async assertCanRequestFeature(params: {
    session: AuthedSession;
    orgId: string;
    featureKey: RequestableFeature;
  }): Promise<void> {
    switch (params.featureKey) {
      case "halo":
        return;
      case "aiGateway": {
        const canInvokeGateway = hasOrganizationAccess({
          session: params.session,
          organizationId: params.orgId,
          scope: "gateway:invoke",
        });
        if (canInvokeGateway) {
          requireGatewayInvoke({
            session: params.session,
            orgId: params.orgId,
          });
        } else {
          requireGatewayRead({
            session: params.session,
            orgId: params.orgId,
          });
        }

        if (
          hasOrganizationAccess({
            session: params.session,
            organizationId: params.orgId,
            scope: "gateway:manage",
          })
        ) {
          throw new ForbiddenError(
            "Organization admins can set up the AI Gateway directly.",
          );
        }

        const { isConfigured } = await new GatewayConfigService(
          this.prisma,
        ).getSetupStatus(params.orgId);
        if (isConfigured) {
          throw new InvalidRequestError(
            "AI Gateway is already set up for this organization.",
          );
        }
        return;
      }
      default: {
        const unhandled: never = params.featureKey;
        throw new Error(`Unhandled feature key: ${String(unhandled)}`);
      }
    }
  }

  private async notifyAdmins(params: {
    session: AuthedSession;
    orgId: string;
    orgName: string | undefined;
    featureKey: RequestableFeature;
  }): Promise<FeatureEnablementRequestStatus> {
    const { session, orgId, orgName, featureKey } = params;
    const requester = session.user;
    const feature = requestableFeatures[featureKey];

    // Owners and admins, whether the role is direct or granted through a group.
    const admins = await this.prisma.organizationMembership.findMany({
      where: {
        orgId,
        userId: { not: requester.id },
        OR: [
          { role: { in: [Role.OWNER, Role.ADMIN] } },
          {
            groupMemberships: {
              some: {
                group: {
                  roleAssignments: {
                    some: {
                      orgId,
                      projectId: null,
                      systemRole: { in: [SystemRole.OWNER, SystemRole.ADMIN] },
                      OR: [
                        { expiresAt: null },
                        { expiresAt: { gt: new Date() } },
                      ],
                    },
                  },
                },
              },
            },
          },
        ],
      },
      select: { user: { select: { email: true } } },
    });
    const adminEmails = [
      ...new Set(
        admins
          .map((a) => a.user.email)
          .filter((email): email is string => Boolean(email)),
      ),
    ];

    if (adminEmails.length === 0) return "no_admins";

    const debounceKey = `feature-enablement-request:${featureKey}:${orgId}`;
    if (redis) {
      const acquired = await redis.set(
        debounceKey,
        requester.id,
        "EX",
        REQUEST_DEBOUNCE_SECONDS,
        "NX",
      );
      if (acquired !== "OK") return "already_requested";
    }

    const sent = await sendFeatureEnablementRequestEmail({
      env,
      to: adminEmails,
      requesterName: requester.name ?? requester.email ?? "A member",
      requesterEmail: requester.email ?? "",
      featureName: feature.name,
      actionVerb: feature.actionVerb,
      settingName: "settingName" in feature ? feature.settingName : undefined,
      setupInstructions:
        "setupInstructions" in feature ? feature.setupInstructions : undefined,
      actionLabel: feature.actionLabel,
      orgName: orgName ?? "your organization",
      settingsPath: feature.settingsPath(orgId),
    });

    if (!sent) {
      await redis?.del(debounceKey).catch((error: unknown) => {
        logger.warn("Failed to clear feature request debounce key", { error });
      });
      return "email_unavailable";
    }

    return "sent";
  }
}
