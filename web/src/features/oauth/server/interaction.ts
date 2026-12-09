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

/** describeRedirectTarget names where the code goes: the host of a web callback, or the whole app-scheme URI, which a scheme alone wouldn't identify. */
function describeRedirectTarget(redirectUri: unknown): string {
  try {
    const url = new URL(String(redirectUri));
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.host
      : `${url.protocol}${url.host ? `//${url.host}` : ""}${url.pathname}`;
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
    // Unknown scopes and ones the application may not have are dropped; if
    // nothing is left, the user would be asked to approve nothing.
    const details = interaction.prompt.details as {
      missingOIDCScope?: string[];
      missingResourceScopes?: Record<string, string[]>;
    };
    if (
      interaction.prompt.name === "consent" &&
      (details.missingOIDCScope ?? []).length === 0 &&
      requestedApiScopes(details.missingResourceScopes).length === 0
    ) {
      return provider.interactionResult(
        http.req,
        http.res,
        {
          error: "invalid_scope",
          error_description: "None of the requested scopes can be granted",
        },
        { mergeWithLastSubmission: false },
      );
    }
    return consentPagePath(uid);
  }
  return provider.interactionResult(
    http.req,
    http.res,
    { login: { accountId: userId } },
    { mergeWithLastSubmission: false },
  );
}

/**
 * assertCanGrant checks the user may bind a grant to the organization: they
 * hold a role there, directly or through a group, and may call the gateway
 * when its scope is asked.
 */
async function assertCanGrant(
  userId: string,
  orgId: string,
  apiScopes: string[],
): Promise<void> {
  const tenant = OrganizationId(orgId);
  const policies = await getPoliciesForUser(prisma, userId);
  if (!policies.some((p) => p.tenantId === tenant && p.effect === "ALLOW")) {
    throw new ForbiddenError("Pick an organization you belong to");
  }
  if (
    apiScopes.includes(GATEWAY_SCOPE) &&
    !(
      isGatewayEnabledForOrganization(orgId) &&
      authorize({ policies: [policies] }, tenant, "gateway:invoke", tenant)
        .success
    )
  ) {
    throw new ForbiddenError(
      "Pick an organization where you can use the gateway",
    );
  }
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
      if (!decision.organizationId) {
        throw new ForbiddenError("Pick an organization you belong to");
      }
      await assertCanGrant(userId, decision.organizationId, apiScopes);
      bound = { orgId: decision.organizationId };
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
