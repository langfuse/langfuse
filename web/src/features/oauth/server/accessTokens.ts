import { prisma } from "@langfuse/shared/src/db";
import {
  CustomRoleId,
  OrganizationId,
  type ProjectId,
} from "@langfuse/shared/rbac";

import { type ApiKeyAuthResults } from "@/src/features/apiKey/authenticator";
import {
  getPoliciesForUser,
  toPrincipalOrganization,
} from "@/src/features/auth/policy/contextResolver";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { unauthorizedError } from "@/src/features/auth/policy/types";
import { type Policy } from "@/src/features/rbac/types";

import { apiScopeActions } from "../scopes";
import { hashOAuthCredential, isOAuthServerEnabled } from "./config";

const scopeRoleId = CustomRoleId("oauth-scopes");

/** Every project of the tenant the policy belongs to. */
const everyProject: ProjectId = "project/*";

const invalidToken = () =>
  unauthorizedError("Invalid or expired OAuth access token");

/**
 * authenticateOAuthAccessToken resolves an access token issued for `resource`
 * into a context whose two policy sets must both allow an action: the user's
 * current roles and the token's scopes in the grant's organization. Nothing is
 * cached, so revocation and role changes apply on the next request; leaving
 * the organization deletes the grant and its tokens.
 */
export async function authenticateOAuthAccessToken(
  token: string,
  resource: string | undefined,
): Promise<ApiKeyAuthResults> {
  if (!isOAuthServerEnabled() || resource === undefined) {
    return invalidToken();
  }
  try {
    const row = await findLiveAccessToken(token, resource);
    if (!row) return invalidToken();
    const { grant } = row;
    const { userId, organization } = grant.organizationMembership;
    return {
      success: true,
      context: {
        principal: {
          kind: "oauth",
          userId,
          clientId: grant.client.clientId,
          grantId: grant.id,
          organizations: [toPrincipalOrganization(organization)],
          boundResource: { orgId: organization.id },
        },
        policies: [
          await getPoliciesForUser(prisma, userId),
          scopePolicies(organization.id, row.scopes),
        ],
      },
    };
  } catch (error) {
    return infrastructureError("failed to verify OAuth access token", error);
  }
}

/** findLiveAccessToken loads an access token issued for `resource` while it and its grant are live, with the grant's user and organization. */
function findLiveAccessToken(token: string, resource: string) {
  const now = new Date();
  return prisma.oAuthToken.findFirst({
    where: {
      id: hashOAuthCredential(token),
      type: "ACCESS",
      resource,
      expiresAt: { gt: now },
      grant: { expiresAt: { gt: now } },
    },
    select: {
      scopes: true,
      grant: {
        select: {
          id: true,
          client: { select: { clientId: true } },
          organizationMembership: {
            select: {
              userId: true,
              organization: {
                include: {
                  projects: {
                    where: { deletedAt: null },
                    select: { id: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
}

/** scopePolicies grants the actions of the token's scopes on the projects of its organization only. */
function scopePolicies(orgId: string, scopes: string[]): Policy[] {
  const actions = apiScopeActions(scopes);
  if (actions.length === 0) return [];
  return [
    {
      id: `${scopeRoleId}:project`,
      roleId: scopeRoleId,
      tenantId: OrganizationId(orgId),
      effect: "ALLOW",
      actions,
      resources: [everyProject],
    },
  ];
}
