import { type PrismaClient, Role, SystemRole } from "@langfuse/shared";
import {
  logger,
  redis,
  sendFeatureEnablementRequestEmail,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import {
  type RequestableFeature,
  requestableFeatures,
} from "@/src/features/feature-enablement-requests/features";
import { captureFeatureEnablementRequested } from "@/src/features/feature-enablement-requests/server/featureEnablementRequestEvents";

const REQUEST_DEBOUNCE_SECONDS = 60 * 60 * 24;

export type FeatureEnablementRequestStatus =
  | "sent"
  | "already_requested"
  | "no_admins"
  | "email_unavailable";

type Requester = {
  id: string;
  name?: string | null;
  email?: string | null;
};

/** Emails the org's owners and admins asking them to enable a feature. At
 * most one request per feature and organization per day. */
export async function requestFeatureFromAdmins({
  prisma,
  requester,
  orgId,
  orgName,
  featureKey,
}: {
  prisma: PrismaClient;
  requester: Requester;
  orgId: string;
  orgName: string | undefined;
  featureKey: RequestableFeature;
}): Promise<{ status: FeatureEnablementRequestStatus }> {
  const status = await notifyAdmins({
    prisma,
    requester,
    orgId,
    orgName,
    featureKey,
  });

  captureFeatureEnablementRequested(requester.id, {
    orgId,
    feature: featureKey,
    status,
    isEmailSent: status === "sent",
  });

  return { status };
}

async function notifyAdmins({
  prisma,
  requester,
  orgId,
  orgName,
  featureKey,
}: {
  prisma: PrismaClient;
  requester: Requester;
  orgId: string;
  orgName: string | undefined;
  featureKey: RequestableFeature;
}): Promise<FeatureEnablementRequestStatus> {
  const feature = requestableFeatures[featureKey];

  // Owners and admins, whether the role is direct or granted through a group.
  const admins = await prisma.organizationMembership.findMany({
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
  const adminEmails = admins
    .map((a) => a.user.email)
    .filter((email): email is string => Boolean(email));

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
    settingName: feature.settingName,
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
