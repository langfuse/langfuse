import { prisma } from "@langfuse/shared/src/db";
import {
  CustomRoleId,
  OrganizationId,
  type ProjectId,
} from "@langfuse/shared/rbac";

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

const scopeRoleId = CustomRoleId("oauth-scopes");

/**
 * authenticateOAuthAccessToken resolves a token issued for `resource` into a
 * context whose two policy sets must both allow an action: the user's current
 * roles and the token's scopes, which apply to every project of the grant's
 * organization. Nothing is cached, so revocation and role changes apply on the
 * next request.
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
    // The client is not loaded: for one identified by its metadata document
    // URL that could fetch the document. Deleting an application removes its
    // grants' bindings, so the binding vouches for the client.
    const [grant, binding] = await Promise.all([
      provider.Grant.find(grantId),
      prisma.oAuthGrantOrganization.findUnique({ where: { grantId } }),
    ]);
    if (
      !grant ||
      grant.isExpired ||
      grant.accountId !== userId ||
      grant.clientId !== clientId ||
      !binding ||
      binding.userId !== userId ||
      binding.clientId !== clientId
    ) {
      return unauthorizedError("Invalid or expired OAuth access token");
    }

    const found = await new OrganizationRepository().getOrganizationByOrgId(
      binding.orgId,
    );
    if (!found.success) return found;
    if (!found.organization) {
      return unauthorizedError(
        "The organization of this OAuth grant was deleted",
      );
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
          boundResource: { orgId: binding.orgId },
        },
        policies: [
          await getPoliciesForUser(prisma, userId),
          scopePolicies(binding.orgId, accessToken.scopes),
        ],
      },
    };
  } catch (error) {
    return infrastructureError("failed to verify OAuth access token", error);
  }
}

/** Every project of the tenant the policy belongs to. */
const everyProject: ProjectId = "project/*";

/** scopePolicies grants the actions of the token's scopes on the projects of its organization only. */
function scopePolicies(orgId: string, scopes: Set<string>): Policy[] {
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
