import { ForbiddenError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId } from "@langfuse/shared/rbac";
import { type IncomingMessage, type ServerResponse } from "http";
import type Provider from "oidc-provider";
import { type Client, type Interaction } from "oidc-provider";
import { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { isGatewayEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { authorize } from "@/src/features/rbac/authorize";
import { type Policy } from "@/src/features/rbac/types";

import { GATEWAY_SCOPE } from "../scopes";
import { getOAuthServer } from "./provider";
import {
  createGrant,
  findBuiltInClient,
  type ResourceScopes,
  scopesOf,
} from "./storage";
import { consentPagePath } from "./utils";

/**
 * TRUSTED_CALLBACKS maps the metadata document URLs of well-known clients,
 * published on their own domain, to the https callbacks known to keep the
 * code with that client: its backend, or its own web origin. A client is
 * shown as verified only when the code goes to one of these. Loopback
 * callbacks reach any program on the device, and relays hand the code on, so
 * neither ever is: vscode.dev/redirect and ChatGPT's connector callback
 * forward it to a target picked by `state` (ChatGPT's to chatgpt://, codex://,
 * codex-dev://, cursor:// or vscode://, among others); Cursor's, Grok's and
 * Postman's pass it to their desktop apps; Google Antigravity's asks the user
 * to paste it into one. A callback whose page cannot be inspected, such as
 * Perplexity's behind a bot challenge, is not listed either.
 */
const TRUSTED_CALLBACKS: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "https://claude.ai/oauth/mcp-oauth-client-metadata",
    ["https://claude.ai/api/mcp/auth_callback"],
  ],
  [
    "https://www.notion.so/oauth/mcp-client-metadata.json",
    ["https://www.notion.so/workflows/mcp/oauth/callback"],
  ],
  [
    "https://replit.com/oauth/client.json",
    ["https://replit.com/connectors/oauth/callback"],
  ],
  [
    "https://api.lovable.dev/.well-known/oauth-client",
    ["https://api.lovable.dev/workspaces/connectors/mcp/oauth/callback"],
  ],
  [
    "https://huggingface.co/chat/api/mcp/oauth/client-metadata",
    ["https://huggingface.co/chat/api/mcp/oauth/callback"],
  ],
  [
    "https://dust.tt/.well-known/oauth-client.json",
    ["https://dust.tt/oauth/mcp/finalize"],
  ],
  [
    "https://app.lobehub.com/oauth/connector/client-metadata.json",
    ["https://app.lobehub.com/oauth/connector/callback"],
  ],
]);

/**
 * ClientTrust is what Langfuse knows of who receives the code: "verified" for
 * a well-known client keeping it on its backend or own web origin, "langfuse"
 * for one of Langfuse's own apps,
 * which runs on the user's device where another program could pose as it,
 * and "unverified" for anyone else.
 */
export type ClientTrust = "verified" | "langfuse" | "unverified";

function clientTrust(clientId: string, redirectUri: string): ClientTrust {
  if (TRUSTED_CALLBACKS.get(clientId)?.includes(redirectUri)) return "verified";
  if (findBuiltInClient(clientId)) return "langfuse";
  return "unverified";
}

/** clientDisplayName is a client's name as it can be shown: without control or formatting characters, which can make it read as another name, and bounded. */
function clientDisplayName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 120);
}

type Http = { req: IncomingMessage; res: ServerResponse };

export type ConsentRequest = {
  clientName: string;
  trust: ClientTrust;
  /** True when the code goes to a program on this device, which can claim to be any client. */
  local: boolean;
  /** For a client known by its metadata document, the host that published it, since anyone can choose the client name. */
  clientHost: string | null;
  /** The host the code is sent to. */
  redirectTarget: string;
  scopes: string[];
};

type ConsentApproval = {
  approve: true;
  organizationId: string;
  /** scopes are the requested scopes the user kept; any others are declined. */
  scopes: string[];
};

export type ConsentDecision = { approve: false } | ConsentApproval;

/** InteractionMismatchError means the browser's interaction cookie belongs to another request or account than the page. */
export class InteractionMismatchError extends Error {}

const ConsentPromptDetails = z.object({
  // The provider always knows openid, even with OpenID Connect off.
  missingOIDCScope: z.array(z.string()).default([]),
  missingResourceScopes: z.record(z.string(), z.array(z.string())).default({}),
});

/** promptedScopes reads what the consent prompt asks for: OpenID Connect scopes, and API scopes per API. */
function promptedScopes(interaction: Interaction) {
  const details = ConsentPromptDetails.parse(interaction.prompt.details);
  return {
    openIdScopes: details.missingOIDCScope,
    resourceScopes: details.missingResourceScopes,
  };
}

/** consentRefusal says why the consent prompt cannot be answered, so the client hears it before the user is asked anything. */
function consentRefusal(interaction: Interaction): string | undefined {
  const { openIdScopes, resourceScopes } = promptedScopes(interaction);
  if (openIdScopes.length > 0) return "OpenID Connect scopes are not supported";
  // Unknown scopes and ones the client may not have were dropped.
  if (scopesOf(resourceScopes).length === 0) {
    return "None of the requested scopes can be granted";
  }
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

/** needsLogin tells whether the provider still has to sign the user in: its login prompt is up, or another account is signed in. Otherwise the prompt is consent. */
function needsLogin(interaction: Interaction, userId: string): boolean {
  return (
    interaction.prompt.name === "login" ||
    interaction.session?.accountId !== userId
  );
}

async function loadInteraction({ req, res }: Http, uid: string) {
  const { provider } = await getOAuthServer();
  const interaction = await provider.interactionDetails(req, res);
  if (interaction.uid !== uid) {
    throw new InteractionMismatchError("This sign-in request is not current");
  }
  return { provider, interaction };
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
  const redirectUrl = new URL(redirectUri);
  return {
    clientName: clientDisplayName(client?.clientName ?? clientId),
    trust: clientTrust(clientId, redirectUri),
    local: redirectUrl.protocol !== "https:",
    clientHost: client?.clientIdMetadataDocument
      ? new URL(clientId).host
      : null,
    redirectTarget: redirectUrl.host,
    scopes: scopesOf(promptedScopes(interaction).resourceScopes),
  };
}

/** resumeInteraction signs the Langfuse user in to the authorization server when needed, otherwise sends them to the consent page. */
export async function resumeInteraction(
  http: Http,
  uid: string,
  userId: string,
): Promise<string> {
  const { provider, interaction } = await loadInteraction(http, uid);
  if (needsLogin(interaction, userId)) {
    // A sign-in starts over: nothing an earlier answer held, such as another
    // account's consent, carries into it.
    return provider.interactionResult(
      http.req,
      http.res,
      { login: { accountId: userId } },
      { mergeWithLastSubmission: false },
    );
  }
  const refusal = consentRefusal(interaction);
  if (!refusal) return consentPagePath(uid);
  return provider.interactionResult(http.req, http.res, {
    error: "invalid_scope",
    error_description: refusal,
  });
}

/** grantedScopes narrows the requested scopes, per API, to those the user kept, leaving out APIs with none left. */
function grantedScopes(
  requested: ResourceScopes,
  kept: string[],
): ResourceScopes {
  const granted: ResourceScopes = {};
  for (const [resource, scopes] of Object.entries(requested)) {
    const keptForResource = scopes.filter((scope) => kept.includes(scope));
    if (keptForResource.length > 0) granted[resource] = keptForResource;
  }
  if (Object.keys(granted).length === 0) {
    throw new ForbiddenError("Pick at least one permission to grant");
  }
  return granted;
}

function mayUseGateway(orgId: string, policies: Policy[]): boolean {
  const tenant = OrganizationId(orgId);
  return (
    isGatewayEnabledForOrganization(orgId) &&
    authorize({ policies: [policies] }, tenant, "gateway:invoke", tenant)
      .success
  );
}

/** grantingMembership is the user's membership in the organization the grant binds to. The user must hold a role there, and may use the gateway when its scope is granted. */
async function grantingMembership(
  userId: string,
  orgId: string,
  scopes: string[],
): Promise<string> {
  const [policies, membership] = await Promise.all([
    getPoliciesForUser(prisma, userId),
    prisma.organizationMembership.findUnique({
      where: { orgId_userId: { orgId, userId } },
      select: { id: true },
    }),
  ]);
  const tenant = OrganizationId(orgId);
  if (
    !membership ||
    !policies.some((p) => p.tenantId === tenant && p.effect === "ALLOW")
  ) {
    throw new ForbiddenError("Pick an organization you belong to");
  }
  if (scopes.includes(GATEWAY_SCOPE) && !mayUseGateway(orgId, policies)) {
    throw new ForbiddenError(
      "Pick an organization where you can use the gateway",
    );
  }
  return membership.id;
}

/** clientRowId returns the oauth_clients row a grant points to, recording the client the first time a user approves it. */
async function clientRowId(client: Client): Promise<string> {
  const name = clientDisplayName(client.clientName ?? client.clientId);
  const row = await prisma.oAuthClient.upsert({
    where: { clientId: client.clientId },
    create: {
      clientId: client.clientId,
      registration: client.clientIdMetadataDocument ? "CIMD" : "BUILT_IN",
      name,
    },
    update: { name },
    select: { id: true },
  });
  return row.id;
}

type NewGrant = {
  client: Client;
  userId: string;
  orgId: string;
  membershipId: string;
  /** requested are the scopes the consent prompt asked for, granted those the user kept. */
  requested: ResourceScopes;
  granted: ResourceScopes;
};

/** approvedGrant is the grant the user's approval makes: the requested scopes they kept, bound to their membership in the picked organization. */
async function approvedGrant(
  provider: Provider,
  interaction: Interaction,
  userId: string,
  approval: ConsentApproval,
): Promise<NewGrant> {
  const requested = promptedScopes(interaction).resourceScopes;
  const granted = grantedScopes(requested, approval.scopes);
  const orgId = approval.organizationId;
  const membershipId = await grantingMembership(
    userId,
    orgId,
    scopesOf(granted),
  );
  const client = await provider.Client.find(
    String(interaction.params.client_id),
  );
  if (!client) throw new ForbiddenError("This client no longer exists");
  return { client, userId, orgId, membershipId, requested, granted };
}

/** providerGrant is the provider's copy of a grant: it holds the kept scopes and declines the others, so the provider does not ask for them again. */
function providerGrant(
  provider: Provider,
  grantId: string,
  newGrant: NewGrant,
) {
  const { client, userId, requested, granted } = newGrant;
  const grant = new provider.Grant({
    accountId: userId,
    clientId: client.clientId,
  });
  grant.jti = grantId;
  for (const [resource, scopes] of Object.entries(granted)) {
    grant.addResourceScope(resource, scopes);
  }
  for (const [resource, scopes] of Object.entries(requested)) {
    const declined = scopes.filter((s) => !granted[resource]?.includes(s));
    if (declined.length > 0) grant.rejectResourceScope(resource, declined);
  }
  return grant;
}

/** saveGrant records an approved grant: first its row, which binds the organization membership, then the provider's copy, then the audit entry. */
async function saveGrant(
  provider: Provider,
  newGrant: NewGrant,
): Promise<string> {
  const { client, userId, orgId, membershipId, granted } = newGrant;
  const grantId = await createGrant({
    clientRowId: await clientRowId(client),
    orgMembershipId: membershipId,
    resourceScopes: granted,
  });
  try {
    await providerGrant(provider, grantId, newGrant).save();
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
    after: { clientId: client.clientId, scopes: scopesOf(granted) },
  });
  return grantId;
}

/** decideInteraction records the user's answer to the consent prompt. What a token can do in each project still follows the user's roles at request time. */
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
  if (!decision.approve) {
    return answerOnce(uid, () =>
      provider.interactionResult(http.req, http.res, {
        error: "access_denied",
        error_description: "The user denied the request",
      }),
    );
  }

  const newGrant = await approvedGrant(provider, interaction, userId, decision);
  return answerOnce(uid, async () => {
    const grantId = await saveGrant(provider, newGrant);
    return provider.interactionResult(http.req, http.res, {
      consent: { grantId },
    });
  });
}
