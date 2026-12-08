import { ForbiddenError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { type IncomingMessage, type ServerResponse } from "http";
import { type Interaction, type InteractionResults } from "oidc-provider";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { authorize } from "@/src/features/rbac/authorize";

import { consentPagePath } from "./config";
import { getOAuthProvider } from "./provider";

type Http = { req: IncomingMessage; res: ServerResponse };

/** InteractionView is what the consent page renders for an interaction. */
export type InteractionView =
  | { kind: "login"; clientName: string }
  | {
      kind: "consent";
      clientName: string;
      redirectTarget: string;
      oidcScopes: string[];
      apiScopes: string[];
    };

/** InteractionMismatchError means the browser's interaction cookie belongs to a different request than the page. */
export class InteractionMismatchError extends Error {}

/** requestedApiScopes lists the Langfuse API scopes asked for across resources: the API and the MCP endpoint, whichever the client named. */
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

/** describeRedirectTarget names where the browser is sent back to: a web host, a loopback port or an app scheme. */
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

/**
 * readInteraction tells the page what the interaction needs from the signed-in
 * user: to be signed in to the authorization server first, or to consent.
 */
export async function readInteraction(
  http: Http,
  uid: string,
  userId: string,
): Promise<InteractionView> {
  const { provider, interaction } = await loadInteraction(http, uid);
  const clientId = String(interaction.params.client_id);
  const client = await provider.Client.find(clientId);
  const clientName = client?.clientName ?? clientId;
  if (needsLogin(interaction, userId)) {
    return { kind: "login", clientName };
  }
  const details = interaction.prompt.details as {
    missingOIDCScope?: string[];
    missingResourceScopes?: Record<string, string[]>;
  };
  return {
    kind: "consent",
    clientName,
    redirectTarget: describeRedirectTarget(interaction.params.redirect_uri),
    oidcScopes: details.missingOIDCScope ?? [],
    apiScopes: requestedApiScopes(details.missingResourceScopes),
  };
}

/**
 * resumeInteraction is where the browser goes when the provider hands an
 * interaction over: a request that needs the Langfuse user signed in to the
 * authorization server is signed in and resumed, anything else goes to the
 * consent page.
 */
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

async function canReadProject(
  userId: string,
  orgId: string,
  projectId: string,
): Promise<boolean> {
  const policies = await getPoliciesForUser(prisma, userId);
  return authorize(
    { policies: [policies] },
    OrganizationId(orgId),
    "project:read",
    ProjectId(projectId),
  ).success;
}

/**
 * decideInteraction records the user's answer. Approving grants every scope
 * the client asked for and may request; API scopes are bound to the project
 * the user picked, which they must be able to read.
 */
export async function decideInteraction(
  http: Http,
  uid: string,
  userId: string,
  decision: { approve: false } | { approve: true; projectId?: string },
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

    let project: { id: string; orgId: string } | null = null;
    if (apiScopes.length > 0) {
      project = decision.projectId
        ? await prisma.project.findFirst({
            where: { id: decision.projectId, deletedAt: null },
            select: { id: true, orgId: true },
          })
        : null;
      if (
        !project ||
        !(await canReadProject(userId, project.orgId, project.id))
      ) {
        throw new ForbiddenError("Pick a project you have access to");
      }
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

    if (project) {
      await prisma.oAuthGrantProject.create({
        data: {
          grantId,
          clientId,
          userId,
          orgId: project.orgId,
          projectId: project.id,
        },
      });
      await auditLog({
        userId,
        orgId: project.orgId,
        projectId: project.id,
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
