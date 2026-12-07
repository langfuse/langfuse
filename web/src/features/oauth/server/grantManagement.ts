import { Role } from "@langfuse/shared";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { type Session } from "next-auth";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

import { type OAuthAccess } from "./config";
import { revokeGrant } from "./grants";
import { describeRedirectTarget } from "./redirectUris";

type SignedInSession = Session & { user: NonNullable<Session["user"]> };

/**
 * ConnectedAppStatus tells whether a grant can still be used: `active` has a
 * live refresh token, `pending` was approved but the client has not exchanged
 * its code yet, and `expired` can never issue tokens again.
 */
type ConnectedAppStatus = "active" | "pending" | "expired";

export type ConnectedApp = {
  id: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  access: OAuthAccess;
  status: ConnectedAppStatus;
  expiresAt: Date | null;
  client: { name: string; clientId: string; redirectTargets: string[] };
  project: { id: string; name: string };
  organization: { id: string; name: string };
  user: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
};

function grantSelect(now: Date) {
  return {
    id: true,
    createdAt: true,
    lastUsedAt: true,
    role: true,
    client: {
      select: { clientName: true, clientId: true, redirectUris: true },
    },
    project: { select: { id: true, name: true } },
    organization: { select: { id: true, name: true } },
    user: { select: { id: true, name: true, email: true, image: true } },
    refreshTokens: {
      where: { usedAt: null, expiresAt: { gt: now } },
      select: { expiresAt: true },
      orderBy: { expiresAt: "desc" },
      take: 1,
    },
    authorizationCodes: {
      where: { consumedAt: null, expiresAt: { gt: now } },
      select: { expiresAt: true },
      take: 1,
    },
    _count: { select: { refreshTokens: true } },
  } satisfies Prisma.OAuthGrantSelect;
}

type GrantRow = Prisma.OAuthGrantGetPayload<{
  select: ReturnType<typeof grantSelect>;
}>;

function grantStatus(grant: GrantRow): ConnectedAppStatus {
  if (grant.refreshTokens.length > 0) return "active";
  if (grant._count.refreshTokens === 0 && grant.authorizationCodes.length > 0)
    return "pending";
  return "expired";
}

function toConnectedApp(grant: GrantRow): ConnectedApp {
  const liveRefreshToken = grant.refreshTokens[0];
  const status = grantStatus(grant);
  return {
    id: grant.id,
    createdAt: grant.createdAt,
    lastUsedAt: grant.lastUsedAt,
    access: grant.role === Role.VIEWER ? "read" : "write",
    status,
    expiresAt: liveRefreshToken?.expiresAt ?? null,
    client: {
      name: grant.client.clientName,
      clientId: grant.client.clientId,
      redirectTargets: [
        ...new Set(grant.client.redirectUris.map(describeRedirectTarget)),
      ],
    },
    project: grant.project,
    organization: grant.organization,
    user: grant.user,
  };
}

async function findConnectedApps(
  where: Prisma.OAuthGrantWhereInput,
): Promise<ConnectedApp[]> {
  const grants = await prisma.oAuthGrant.findMany({
    where: { ...where, revokedAt: null, project: { deletedAt: null } },
    select: grantSelect(new Date()),
    orderBy: { createdAt: "desc" },
  });
  return grants.map(toConnectedApp);
}

/** listUserConnectedApps lists every app the user has authorized, across all their projects. */
export function listUserConnectedApps(userId: string): Promise<ConnectedApp[]> {
  return findConnectedApps({ userId });
}

/**
 * listProjectConnectedApps lists the apps authorized for a project. Members
 * who can read the project's member list see everyone's connections; others
 * see only their own.
 */
export async function listProjectConnectedApps(
  session: SignedInSession,
  projectId: string,
): Promise<{ apps: ConnectedApp[]; canManageAll: boolean }> {
  const canSeeAll = hasProjectAccess({
    session,
    projectId,
    scope: "projectMembers:read",
  });
  const apps = await findConnectedApps({
    projectId,
    ...(canSeeAll ? {} : { userId: session.user.id }),
  });
  return {
    apps,
    canManageAll: hasProjectAccess({
      session,
      projectId,
      scope: "projectMembers:CUD",
    }),
  };
}

/**
 * disconnectApp revokes a grant. Users can always revoke their own; revoking
 * another member's needs permission to manage the project's members.
 */
export async function disconnectApp(
  session: SignedInSession,
  grantId: string,
): Promise<void> {
  const grant = await prisma.oAuthGrant.findFirst({
    where: { id: grantId, revokedAt: null },
    select: {
      id: true,
      userId: true,
      orgId: true,
      projectId: true,
      role: true,
      client: { select: { clientName: true } },
    },
  });
  const isOwn = grant?.userId === session.user.id;
  if (
    !grant ||
    (!isOwn &&
      !hasProjectAccess({
        session,
        projectId: grant.projectId,
        scope: "projectMembers:read",
      }))
  ) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Connection not found" });
  }
  if (
    !isOwn &&
    !hasProjectAccess({
      session,
      projectId: grant.projectId,
      scope: "projectMembers:CUD",
    })
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You don't have permission to disconnect other members' apps",
    });
  }

  await prisma.$transaction((tx) =>
    revokeGrant(tx, grant.id, isOwn ? "revoked_by_user" : "revoked_by_admin"),
  );
  await auditLog({
    userId: session.user.id,
    orgId: grant.orgId,
    projectId: grant.projectId,
    resourceType: "oauthGrant",
    resourceId: grant.id,
    action: "revoke",
    before: {
      clientName: grant.client.clientName,
      userId: grant.userId,
      role: grant.role,
    },
  });
}
