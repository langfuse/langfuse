import { ForbiddenError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId } from "@langfuse/shared/rbac";
import { type IncomingMessage, type ServerResponse } from "http";
import { type Interaction, type InteractionResults } from "oidc-provider";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { isGatewayEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { authorize } from "@/src/features/rbac/authorize";

import { GATEWAY_SCOPE, MCP_SCOPES } from "../scopes";
import {
  clientDisplayName,
  findBuiltInClient,
  isVerifiedClient,
} from "./clients";
import { consentPagePath } from "./config";
import { createGrant } from "./grants";
import { getOAuthProvider } from "./provider";

type Http = { req: IncomingMessage; res: ServerResponse };

export type ConsentRequest = {
  clientName: string;
  /** True for Langfuse's own clients, and for a well-known client receiving the code at a callback known to end at its own backend. */
  verified: boolean;
  /** True when the code goes to a program on this device, which can claim to be any client. */
  local: boolean;
  /** For a client known by its metadata document, the host that published it, since anyone can choose the client name. */
  clientHost: string | null;
  redirectTarget: string;
  scopes: string[];
};

export type ConsentDecision =
  | { approve: false }
  /** scopes are the requested scopes the user kept; any others are declined. */
  | { approve: true; organizationId: string; scopes: string[] };

/** InteractionMismatchError means the browser's interaction cookie belongs to another request or account than the page. */
export class InteractionMismatchError extends Error {}

/** requestedScopes reads what the consent prompt asks for, per API. */
function requestedScopes(interaction: Interaction) {
  const details = interaction.prompt.details as {
    missingOIDCScope?: string[];
    missingResourceScopes?: Record<string, string[]>;
  };
  const resourceScopes = details.missingResourceScopes ?? {};
  return {
    resourceScopes,
    scopes: [...new Set(Object.values(resourceScopes).flat())],
    // The provider always knows openid, even with OpenID Connect off.
    openId: details.missingOIDCScope ?? [],
  };
}

/** consentRefusal says why a consent prompt cannot be answered, so the client hears it before the user is asked anything. */
function consentRefusal(interaction: Interaction): string | undefined {
  if (interaction.prompt.name !== "consent") return undefined;
  const { scopes, openId } = requestedScopes(interaction);
  if (openId.length > 0) return "OpenID Connect scopes are not supported";
  // Unknown scopes and ones the client may not have were dropped.
  if (scopes.length === 0) return "None of the requested scopes can be granted";
  return undefined;
}

/** answerOnce runs the step that answers a sign-in request, refusing any other answer to it, even a concurrent one. */
async function answerOnce<T>(uid: string, answer: () => Promise<T>) {
  const key = { kind: "Interaction", id: uid };
  const { count } = await prisma.oAuthFlowState.updateMany({
    where: { ...key, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (count === 0) {
    throw new ForbiddenError("This sign-in request was already answered");
  }
  try {
    return await answer();
  } catch (error) {
    await prisma.oAuthFlowState.updateMany({
      where: key,
      data: { consumedAt: null },
    });
    throw error;
  }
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
function describeRedirectTarget(redirectUri: string): string {
  const url = URL.parse(redirectUri);
  if (!url) return "an unknown address";
  return url.protocol === "http:" || url.protocol === "https:"
    ? url.host
    : `${url.protocol}${url.host ? `//${url.host}` : ""}${url.pathname}`;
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
  const client = await provider.Client.find(clientId);
  const redirectUri = String(interaction.params.redirect_uri);
  return {
    clientName: clientDisplayName(client?.clientName ?? clientId),
    verified: isVerifiedClient(clientId, redirectUri),
    local: URL.parse(redirectUri)?.protocol !== "https:",
    clientHost: client?.clientIdMetadataDocument
      ? new URL(clientId).host
      : null,
    redirectTarget: describeRedirectTarget(redirectUri),
    scopes: requestedScopes(interaction).scopes,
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
    const refusal = consentRefusal(interaction);
    if (!refusal) return consentPagePath(uid);
    return provider.interactionResult(
      http.req,
      http.res,
      { error: "invalid_scope", error_description: refusal },
      { mergeWithLastSubmission: false },
    );
  }
  return provider.interactionResult(
    http.req,
    http.res,
    { login: { accountId: userId } },
    { mergeWithLastSubmission: false },
  );
}

/** assertCanGrant checks the user holds a role in the organization, and may call the gateway when its scope is asked. */
async function assertCanGrant(
  userId: string,
  orgId: string,
  scopes: string[],
): Promise<void> {
  const tenant = OrganizationId(orgId);
  const policies = await getPoliciesForUser(prisma, userId);
  if (!policies.some((p) => p.tenantId === tenant && p.effect === "ALLOW")) {
    throw new ForbiddenError("Pick an organization you belong to");
  }
  if (
    scopes.includes(GATEWAY_SCOPE) &&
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

/** clientRowId returns the oauth_clients row a grant points to, recording a built-in client or one known by its metadata document the first time a user approves it. */
async function clientRowId(client: {
  clientId: string;
  clientName?: string;
  redirectUris?: readonly string[];
}): Promise<string> {
  const builtIn = findBuiltInClient(client.clientId);
  const registration = builtIn ? "BUILT_IN" : "CIMD";
  const data = builtIn
    ? {
        name: builtIn.name,
        redirectUris: builtIn.redirectUris,
        allowedScopes: builtIn.allowedScopes,
      }
    : {
        name: clientDisplayName(client.clientName ?? client.clientId),
        redirectUris: [...(client.redirectUris ?? [])],
        allowedScopes: MCP_SCOPES,
      };
  const row = await prisma.oAuthClient.upsert({
    where: { clientId: client.clientId },
    create: { clientId: client.clientId, registration, ...data },
    update: data,
    select: { id: true },
  });
  return row.id;
}

/** keptResourceScopes narrows the requested scopes, per API, to those the user kept, leaving out APIs with none left. */
function keptResourceScopes(
  requested: Record<string, string[]>,
  kept: string[],
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [resource, scopes] of Object.entries(requested)) {
    const granted = scopes.filter((scope) => kept.includes(scope));
    if (granted.length > 0) result[resource] = granted;
  }
  return result;
}

/**
 * decideInteraction records the user's answer. Approving binds the grant to
 * the user's membership in the picked organization, with the requested scopes
 * the user kept. What a token can do in each project still follows the
 * user's roles at request time.
 */
export async function decideInteraction(
  http: Http,
  uid: string,
  userId: string,
  decision: ConsentDecision,
): Promise<string> {
  const { provider, interaction } = await loadInteraction(http, uid);
  if (
    interaction.prompt.name !== "consent" ||
    interaction.session?.accountId !== userId
  ) {
    throw new ForbiddenError("This sign-in request is not awaiting consent");
  }

  const finish = (result: InteractionResults) =>
    provider.interactionResult(http.req, http.res, result, {
      mergeWithLastSubmission: true,
    });
  if (!decision.approve) {
    return answerOnce(uid, () =>
      finish({
        error: "access_denied",
        error_description: "The user denied the request",
      }),
    );
  }

  const requested = requestedScopes(interaction).resourceScopes;
  const resourceScopes = keptResourceScopes(requested, decision.scopes);
  const scopes = [...new Set(Object.values(resourceScopes).flat())];
  if (scopes.length === 0) {
    throw new ForbiddenError("Pick at least one permission to grant");
  }
  const orgId = decision.organizationId;
  await assertCanGrant(userId, orgId, scopes);
  const membership = await prisma.organizationMembership.findUnique({
    where: { orgId_userId: { orgId, userId } },
    select: { id: true },
  });
  if (!membership) {
    throw new ForbiddenError("Pick an organization you belong to");
  }
  const clientId = String(interaction.params.client_id);
  const client = await provider.Client.find(clientId);
  if (!client) throw new ForbiddenError("This client no longer exists");

  return answerOnce(uid, async () => {
    const grantId = await createGrant({
      clientRowId: await clientRowId(client),
      orgMembershipId: membership.id,
      resourceScopes,
    });
    const grant = new provider.Grant({
      jti: grantId,
      accountId: userId,
      clientId,
    } as ConstructorParameters<typeof provider.Grant>[0]);
    for (const [resource, scopes] of Object.entries(requested)) {
      const granted = resourceScopes[resource] ?? [];
      if (granted.length > 0) {
        grant.addResourceScope(resource, granted.join(" "));
      }
      // Recorded as declined, so the provider does not ask for them again.
      const declined = scopes.filter((scope) => !granted.includes(scope));
      if (declined.length > 0) {
        grant.rejectResourceScope(resource, declined.join(" "));
      }
    }
    try {
      await grant.save();
    } catch (error) {
      await prisma.oAuthGrant.deleteMany({ where: { id: grantId } });
      throw error;
    }
    await auditLog({
      userId,
      orgId,
      resourceType: "oauthGrant",
      resourceId: grantId,
      action: "create",
      after: { clientId, scopes },
    });
    return finish({ consent: { grantId } });
  });
}
