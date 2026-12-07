import { ForbiddenError, Role } from "@langfuse/shared";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
} from "@langfuse/shared/rbac";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { authorize } from "@/src/features/rbac/authorize";
import { type Policy } from "@/src/features/rbac/types";

import {
  type AuthorizationRequest,
  buildRedirectUrl,
  errorRedirectUrl,
  validateAuthorizationRequest,
} from "./authorizationRequest";
import {
  AUTHORIZATION_CODE_TTL_SECONDS,
  grantedScope,
  type OAuthAccess,
} from "./config";
import { OAuthError } from "./errors";
import {
  AUTHORIZATION_CODE_PREFIX,
  generateSecret,
  hashSecret,
} from "./tokens";

const ROLE_FOR_ACCESS: Record<OAuthAccess, Role> = {
  read: Role.VIEWER,
  write: Role.MEMBER,
};

/** GrantCeiling is what a grant caps its tokens to: one project, at one role. */
type GrantCeiling = { orgId: string; projectId: string; role: Role };

/**
 * grantCeilingPolicies binds the grant's role to its project only. A token's
 * requests must pass both these and the user's live policies, so the token can
 * never exceed what the user may do today, nor what they consented to.
 */
export function grantCeilingPolicies(grant: GrantCeiling): Policy[] {
  const roleId = SystemRoleId(grant.role);
  const tenantId = OrganizationId(grant.orgId);
  const resources = [ProjectId(grant.projectId)];
  return systemRoleAccessRights[grant.role].policies.flatMap((policy) =>
    policy.resourceKind === "project"
      ? [
          {
            id: `${roleId}:project`,
            roleId,
            tenantId,
            effect: policy.effect,
            actions: policy.actions,
            resources,
          },
        ]
      : [],
  );
}

/** canUserReadProject reports whether the user's live roles allow reading the project. */
export async function canUserReadProject(
  tx: Prisma.TransactionClient,
  userId: string,
  orgId: string,
  projectId: string,
): Promise<boolean> {
  const policies = await getPoliciesForUser(tx, userId);
  return authorize(
    { policies: [policies] },
    OrganizationId(orgId),
    "project:read",
    ProjectId(projectId),
  ).success;
}

/**
 * approveAuthorization records the user's consent as a new grant, replacing
 * any earlier grant of theirs for the same client, and returns the redirect
 * that hands the client a single-use authorization code.
 */
export async function approveAuthorization(params: {
  userId: string;
  request: AuthorizationRequest;
  projectId: string;
  access: OAuthAccess;
}): Promise<{ redirectUrl: string }> {
  const validated = await validateAuthorizationRequest(params.request);
  if (validated.requestedAccess === "read" && params.access === "write") {
    throw new OAuthError(
      "invalid_scope",
      "The client requested read access only",
    );
  }

  const project = await prisma.project.findFirst({
    where: { id: params.projectId, deletedAt: null },
    select: { id: true, orgId: true },
  });
  if (
    !project ||
    !(await canUserReadProject(
      prisma,
      params.userId,
      project.orgId,
      project.id,
    ))
  ) {
    throw new ForbiddenError("You don't have access to this project");
  }

  const code = generateSecret(AUTHORIZATION_CODE_PREFIX);
  const role = ROLE_FOR_ACCESS[params.access];
  const grant = await prisma.$transaction(async (tx) => {
    await revokeActiveGrants(tx, {
      userId: params.userId,
      oauthClientId: validated.client.id,
      reason: "replaced",
    });
    return tx.oAuthGrant.create({
      select: { id: true },
      data: {
        userId: params.userId,
        oauthClientId: validated.client.id,
        orgId: project.orgId,
        projectId: project.id,
        role,
        scope: grantedScope(params.access),
        resource: validated.resource,
        authorizationCodes: {
          create: {
            codeHash: hashSecret(code),
            redirectUri: validated.redirectUri,
            codeChallenge: validated.codeChallenge,
            expiresAt: new Date(
              Date.now() + AUTHORIZATION_CODE_TTL_SECONDS * 1000,
            ),
          },
        },
      },
    });
  });
  await auditLog({
    userId: params.userId,
    orgId: project.orgId,
    projectId: project.id,
    resourceType: "oauthGrant",
    resourceId: grant.id,
    action: "create",
    after: { clientName: validated.client.clientName, role },
  });

  return {
    redirectUrl: buildRedirectUrl(validated.redirectUri, {
      code,
      state: validated.state,
    }),
  };
}

/** denyAuthorization returns the redirect that tells the client the user declined. */
export async function denyAuthorization(
  request: AuthorizationRequest,
): Promise<{ redirectUrl: string }> {
  const validated = await validateAuthorizationRequest(request);
  return {
    redirectUrl: errorRedirectUrl(
      validated.redirectUri,
      new OAuthError("access_denied", "The user denied the request"),
      validated.state,
    ),
  };
}

/** revokeGrant ends a grant and deletes its access tokens; its refresh tokens stop working with it. */
export async function revokeGrant(
  tx: Prisma.TransactionClient,
  grantId: string,
  reason: string,
): Promise<void> {
  await tx.oAuthGrant.updateMany({
    where: { id: grantId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  await tx.oAuthAccessToken.deleteMany({ where: { grantId } });
}

async function revokeActiveGrants(
  tx: Prisma.TransactionClient,
  params: { userId: string; oauthClientId: string; reason: string },
): Promise<void> {
  const active = await tx.oAuthGrant.findMany({
    where: {
      userId: params.userId,
      oauthClientId: params.oauthClientId,
      revokedAt: null,
    },
    select: { id: true },
  });
  for (const grant of active) {
    await revokeGrant(tx, grant.id, params.reason);
  }
}
