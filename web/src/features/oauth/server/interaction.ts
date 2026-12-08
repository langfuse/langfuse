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

export type ConsentRequest = {
  clientName: string;
  /** True for Langfuse's own applications, which an instance admin marks. */
  firstParty: boolean;
  /** For a client identified by its metadata document URL, the host that published it, since anyone can choose the client name. */
  clientHost: string | null;
  redirectTarget: string;
  oidcScopes: string[];
  apiScopes: string[];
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
  return {
    clientName: client?.clientName ?? clientId,
    firstParty: application?.isFirstParty ?? false,
    clientHost: client?.clientIdMetadataDocument
      ? new URL(clientId).host
      : null,
    redirectTarget: describeRedirectTarget(interaction.params.redirect_uri),
    oidcScopes: details.missingOIDCScope ?? [],
    apiScopes: requestedApiScopes(details.missingResourceScopes),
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

/** decideInteraction records the user's answer. API scopes are bound to the picked project, which the user must be able to read. */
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
