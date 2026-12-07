import { ForbiddenError, Role } from "@langfuse/shared";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
} from "@langfuse/shared/rbac";

import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { type Policy } from "@/src/features/rbac/types";

import {
  type AuthorizationRequest,
  buildRedirectUrl,
  errorRedirectUrl,
  validateAuthorizationRequest,
} from "./authorizationRequest";
import { AUTHORIZATION_CODE_TTL_SECONDS } from "./config";
import { OAuthError } from "./errors";
import {
  AUTHORIZATION_CODE_PREFIX,
  generateSecret,
  hashSecret,
} from "./tokens";

/** OAuthAccess is the ceiling a user picks at consent. */
export type OAuthAccess = "read" | "write";

const ROLE_FOR_ACCESS: Record<OAuthAccess, Role> = {
  read: Role.VIEWER,
  write: Role.MEMBER,
};

/** GrantCeiling is what a grant caps its tokens to: every project of one organization, at one role. */
type GrantCeiling = { orgId: string; role: Role };

/**
 * grantCeilingPolicies binds the grant's role to every project of its
 * organization. A token's requests must pass both these and the user's live
 * policies, so the token can never exceed what the user may do today in a
 * given project, nor what they consented to.
 */
export function grantCeilingPolicies(grant: GrantCeiling): Policy[] {
  const roleId = SystemRoleId(grant.role);
  const tenantId = OrganizationId(grant.orgId);
  const resources = [ProjectId("*")];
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

/** hasRoleInOrg reports whether the user's live policies give them any role in the organization. */
export function hasRoleInOrg(policies: Policy[], orgId: string): boolean {
  const tenantId = OrganizationId(orgId);
  return policies.some((policy) => policy.tenantId === tenantId);
}

/**
 * approveAuthorization records the user's consent for one organization as a
 * new grant, replacing any earlier grant of theirs for the same client, and
 * returns the redirect that hands the client a single-use authorization code.
 */
export async function approveAuthorization(params: {
  userId: string;
  request: AuthorizationRequest;
  orgId: string;
  access: OAuthAccess;
}): Promise<{ redirectUrl: string }> {
  const validated = await validateAuthorizationRequest(params.request);

  const policies = await getPoliciesForUser(prisma, params.userId);
  if (!hasRoleInOrg(policies, params.orgId)) {
    throw new ForbiddenError("You don't have access to this organization");
  }

  const code = generateSecret(AUTHORIZATION_CODE_PREFIX);
  await prisma.$transaction(async (tx) => {
    await revokeActiveGrants(tx, {
      userId: params.userId,
      oauthClientId: validated.client.id,
      reason: "replaced",
    });
    await tx.oAuthGrant.create({
      data: {
        userId: params.userId,
        oauthClientId: validated.client.id,
        orgId: params.orgId,
        role: ROLE_FOR_ACCESS[params.access],
        scope: validated.scope,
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
