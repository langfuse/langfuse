import { ForbiddenError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId } from "@langfuse/shared/rbac";
import { type IncomingMessage, type ServerResponse } from "http";
import { type Interaction, type InteractionResults } from "oidc-provider";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { isGatewayEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { authorize } from "@/src/features/rbac/authorize";

import { GATEWAY_SCOPE } from "../scopes";

import { consentPagePath } from "./config";
import { getOAuthProvider } from "./provider";

type Http = { req: IncomingMessage; res: ServerResponse };

export type ConsentRequest = {
  clientName: string;
  /** True for Langfuse's own applications, which an instance admin marks. */
  firstParty: boolean;
  /** For a client identified by its metadata document URL, the host that published it, since anyone can choose the client name. */
  clientHost: string | null;
  redirectTarget: string;
  oidcScopes: string[];
  apiScopes: string[];
  /** True when API scopes are asked, which the user grants in one organization. */
  needsOrganization: boolean;
};

/** InteractionMismatchError means the browser's interaction cookie belongs to another request or account than the page. */
export class InteractionMismatchError extends Error {}

/** requestedApiScopes collects API scopes across resources, as clients name either the API or the MCP endpoint. */
function requestedApiScopes(
  missingResourceScopes: Record<string, string[]> | undefined,
): string[] {
  return [...new Set(Object.values(missingResourceScopes ?? {}).flat())];
}

function needsLogin(interaction: Interaction, userId: string): boolean {
  return (
    interaction.prompt.name === "login" ||
    interaction.session?.accountId !== userId
  );
}

async function loadInteraction({ req, res }: Http, uid: string) {
  const provider = await getOAuthProvider();
  const interaction = await provider.interactionDetails(req, res);
  if (interaction.uid !== uid) {
    throw new InteractionMismatchError("This sign-in request is not current");
  }
  return { provider, interaction };
}

function describeRedirectTarget(redirectUri: unknown): string {
  try {
    const url = new URL(String(redirectUri));
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.host
      : `${url.protocol}//`;
  } catch {
    return "an unknown address";
  }
}

export async function readConsentRequest(
  http: Http,
  uid: string,
  userId: string,
): Promise<ConsentRequest> {
  const { provider, interaction } = await loadInteraction(http, uid);
  if (needsLogin(interaction, userId)) {
    throw new InteractionMismatchError("Sign in again from the application");
  }
  const clientId = String(interaction.params.client_id);
  const [client, application] = await Promise.all([
    provider.Client.find(clientId),
    prisma.oAuthApplication.findUnique({
      where: { clientId },
      select: { isFirstParty: true },
    }),
  ]);
  const details = interaction.prompt.details as {
    missingOIDCScope?: string[];
    missingResourceScopes?: Record<string, string[]>;
  };
  const apiScopes = requestedApiScopes(details.missingResourceScopes);
  return {
    clientName: client?.clientName ?? clientId,
    firstParty: application?.isFirstParty ?? false,
    clientHost: client?.clientIdMetadataDocument
      ? new URL(clientId).host
      : null,
    redirectTarget: describeRedirectTarget(interaction.params.redirect_uri),
    oidcScopes: details.missingOIDCScope ?? [],
    apiScopes,
    needsOrganization: apiScopes.length > 0,
  };
}

/** resumeInteraction signs the Langfuse user in to the authorization server when needed, otherwise sends them to the consent page. */
export async function resumeInteraction(
  http: Http,
  uid: string,
  userId: string,
): Promise<string> {
  const { provider, interaction } = await loadInteraction(http, uid);
  if (!needsLogin(interaction, userId)) {
    return consentPagePath(uid);
  }
  return provider.interactionResult(
    http.req,
    http.res,
    { login: { accountId: userId } },
    { mergeWithLastSubmission: false },
  );
}

/** isMember reports whether the user holds any role in the organization, directly or through a group. */
async function isMember(userId: string, orgId: string): Promise<boolean> {
  const tenant = OrganizationId(orgId);
  const policies = await getPoliciesForUser(prisma, userId);
  return policies.some(
    (policy) => policy.tenantId === tenant && policy.effect === "ALLOW",
  );
}

async function canInvokeGateway(
  userId: string,
  orgId: string,
): Promise<boolean> {
  if (!isGatewayEnabledForOrganization(orgId)) return false;
  const tenant = OrganizationId(orgId);
  const policies = await getPoliciesForUser(prisma, userId);
  return authorize({ policies: [policies] }, tenant, "gateway:invoke", tenant)
    .success;
}

/**
 * decideInteraction records the user's answer. API scopes are bound to the
 * picked organization, where the user must be a member, and allowed to call
 * the gateway when its scope is asked. What a token can do in each project
 * follows the user's roles at request time.
 */
export async function decideInteraction(
  http: Http,
  uid: string,
  userId: string,
  decision: { approve: false } | { approve: true; organizationId?: string },
): Promise<string> {
  const { provider, interaction } = await loadInteraction(http, uid);
  if (
    interaction.prompt.name !== "consent" ||
    interaction.session?.accountId !== userId
  ) {
    throw new ForbiddenError("This sign-in request is not awaiting consent");
  }

  let result: InteractionResults;
  if (!decision.approve) {
    result = {
      error: "access_denied",
      error_description: "The user denied the request",
    };
  } else {
    const details = interaction.prompt.details as {
      missingOIDCScope?: string[];
      missingOIDCClaims?: string[];
      missingResourceScopes?: Record<string, string[]>;
    };
    const apiScopes = requestedApiScopes(details.missingResourceScopes);

    let bound: { orgId: string } | null = null;
    if (apiScopes.length > 0) {
      const organization = decision.organizationId
        ? await prisma.organization.findUnique({
            where: { id: decision.organizationId },
            select: { id: true },
          })
        : null;
      if (!organization || !(await isMember(userId, organization.id))) {
        throw new ForbiddenError("Pick an organization you belong to");
      }
      if (
        apiScopes.includes(GATEWAY_SCOPE) &&
        !(await canInvokeGateway(userId, organization.id))
      ) {
        throw new ForbiddenError(
          "Pick an organization where you can use the gateway",
        );
      }
      bound = { orgId: organization.id };
    }

    const clientId = String(interaction.params.client_id);
    const grant = new provider.Grant({ accountId: userId, clientId });
    const oidcScopes = details.missingOIDCScope ?? [];
    if (oidcScopes.length > 0) grant.addOIDCScope(oidcScopes.join(" "));
    const oidcClaims = details.missingOIDCClaims ?? [];
    if (oidcClaims.length > 0) grant.addOIDCClaims(oidcClaims);
    for (const [resource, scopes] of Object.entries(
      details.missingResourceScopes ?? {},
    )) {
      grant.addResourceScope(resource, scopes.join(" "));
    }
    const grantId = await grant.save();

    if (bound) {
      await prisma.oAuthGrantOrganization.create({
        data: { grantId, clientId, userId, ...bound },
      });
      await auditLog({
        userId,
        orgId: bound.orgId,
        resourceType: "oauthGrant",
        resourceId: grantId,
        action: "create",
        after: { clientId, scopes: apiScopes },
      });
    }
    result = { consent: { grantId } };
  }

  return provider.interactionResult(http.req, http.res, result, {
    mergeWithLastSubmission: true,
  });
}
