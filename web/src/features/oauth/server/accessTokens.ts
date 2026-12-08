import { prisma } from "@langfuse/shared/src/db";
import { CustomRoleId, OrganizationId, ProjectId } from "@langfuse/shared/rbac";

import { type ApiKeyAuthResults } from "@/src/features/apiKey/authenticator";
import { invalidCredentials } from "@/src/features/apiKey/verifier";
import {
  getPoliciesForUser,
  toPrincipalOrganization,
} from "@/src/features/auth/policy/contextResolver";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { OrganizationRepository } from "@/src/features/auth/policy/organizationRepository";
import { unauthorizedError } from "@/src/features/auth/policy/types";
import { type Policy } from "@/src/features/rbac/types";

import { apiScopeActions } from "../scopes";
import { getApiResource, isOAuthServerEnabled } from "./config";
import { getOAuthProvider } from "./provider";

/** scopeRoleId names the policy set a token's scopes grant, which no stored role shares. */
const scopeRoleId = CustomRoleId("oauth-scopes");

/**
 * authenticateOAuthAccessToken resolves an OAuth access token issued for the
 * resource the caller serves into an authorization context with two policy sets that must
 * both allow an action: the user's current roles, and the actions the
 * token's scopes grant on its bound project. Each request reads the token,
 * its grant and the user's roles, so revocation and role changes apply
 * immediately.
 */
export async function authenticateOAuthAccessToken(
  token: string,
  resource: string = getApiResource(),
): Promise<ApiKeyAuthResults> {
  if (!isOAuthServerEnabled()) return unauthorizedError(invalidCredentials);
  try {
    const provider = await getOAuthProvider();
    const accessToken = await provider.AccessToken.find(token);
    if (!accessToken || accessToken.aud !== resource) {
      return unauthorizedError("Invalid or expired OAuth access token");
    }
    const { accountId: userId, clientId, grantId } = accessToken;
    if (!userId || !clientId || !grantId) {
      return unauthorizedError("Invalid or expired OAuth access token");
    }
    const [grant, client, binding] = await Promise.all([
      provider.Grant.find(grantId),
      provider.Client.find(clientId),
      prisma.oAuthGrantProject.findUnique({ where: { grantId } }),
    ]);
    if (
      !grant ||
      grant.isExpired ||
      grant.accountId !== userId ||
      grant.clientId !== clientId ||
      !client ||
      !binding
    ) {
      return unauthorizedError("Invalid or expired OAuth access token");
    }

    const found = await new OrganizationRepository().getOrganizationByProjectId(
      binding.projectId,
    );
    if (!found.success) return found;
    if (!found.organization || found.organization.id !== binding.orgId) {
      return unauthorizedError("The project of this OAuth grant was deleted");
    }

    return {
      success: true,
      context: {
        principal: {
          kind: "oauth",
          userId,
          clientId,
          grantId,
          organizations: [toPrincipalOrganization(found.organization)],
          boundResource: { orgId: binding.orgId, projectId: binding.projectId },
        },
        policies: [
          await getPoliciesForUser(prisma, userId),
          scopePolicies(binding.orgId, binding.projectId, accessToken.scopes),
        ],
      },
    };
  } catch (error) {
    return infrastructureError("failed to verify OAuth access token", error);
  }
}

/** scopePolicies grants the actions of the token's scopes on its project only. */
function scopePolicies(
  orgId: string,
  projectId: string,
  scopes: Set<string>,
): Policy[] {
  const actions = apiScopeActions(scopes);
  if (actions.length === 0) return [];
  return [
    {
      id: `${scopeRoleId}:project`,
      roleId: scopeRoleId,
      tenantId: OrganizationId(orgId),
      effect: "ALLOW",
      actions,
      resources: [ProjectId(projectId)],
    },
  ];
}
