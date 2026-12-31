/**
 * MCP (Model Context Protocol) Server API Endpoint
 *
 * This endpoint implements the MCP protocol for Langfuse, enabling AI assistants
 * like Claude Desktop and Cursor to directly query, create, and manage Langfuse prompts.
 *
 * Architecture:
 * - Stateless per-request pattern (fresh server instance per request)
 * - Streamable HTTP transport, serving 2025-era clients and 2026-07-28 clients
 * - BasicAuth using Langfuse API keys, or OAuth access tokens issued for this endpoint
 * - Context captured in closures (no session storage)
 *
 * Transport: Streamable HTTP (NOT the deprecated HTTP+SSE transport)
 * - Single endpoint handles POST (JSON-RPC), GET (SSE streams), DELETE (sessions)
 * - JSON-RPC messages sent via POST body
 * - No separate /message endpoint needed
 *
 * Note: This endpoint does NOT use withMiddlewares() like other public APIs because
 * the transport layer needs direct response control for both JSON and SSE responses.
 * Error handling, header validation, and CORS are implemented in this route layer.
 *
 * Authentication: the API key's secret key, as BasicAuth (Project ID:Secret Key) or Bearer - LF-1927
 * Resources: Added in LF-1928
 * Tools: Added in LF-1929
 */

import { type NextApiRequest, type NextApiResponse } from "next";
import { handleMcpRequest } from "@/src/features/mcp/server/transport";
import { readSelectedToolsets } from "@/src/features/mcp/server/toolsets";
import { validateMcpRequestSecurity } from "@/src/features/mcp/server/security";
import { formatErrorForUser } from "@/src/features/mcp/core/error-formatting";
import { mcpAuthMethod } from "@/src/features/mcp/core/run-mcp-tool";
import { type ServerContext } from "@/src/features/mcp/types";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import {
  addUserToSpan,
  getCurrentSpan,
  logger,
} from "@langfuse/shared/src/server";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";
import {
  BaseError,
  ForbiddenError,
  safeJsonParse,
  UnauthorizedError,
} from "@langfuse/shared";
import { ProtocolErrorCode } from "@modelcontextprotocol/server";
import { ZodError } from "zod";
import { isUserInputError } from "@/src/features/mcp/core/errors";
import { authenticator } from "@/src/features/apiKeys/server/auth/authenticator";
import {
  type AuthorizationContext,
  type Principal,
} from "@/src/features/auth/policy/types";
import { getOrganization } from "@/src/features/auth/policy/helpers";
import { IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER } from "@langfuse/shared/in-app-agent";
import { InAppAgentMcpRunOverrideSchema } from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import {
  getMcpResource,
  getMcpResourceMetadataUrl,
  isOAuthServerEnabled,
  presentsOAuthAccessToken,
} from "@/src/features/oauth/server/utils";
import { MCP_SCOPES } from "@/src/features/oauth/scopes";
import { prisma } from "@langfuse/shared/src/db";
import { authorizeHaloAutomationTools } from "@langfuse/shared/in-app-agent/server/automationExecution";
import { toApiAccessScope } from "@/src/features/public-api/server/toApiAccessScope";

/**
 * MCP API Route Handler
 *
 * Handles MCP protocol requests using Streamable HTTP (SSE) transport.
 *
 * Request flow:
 * 1. Validate Host/Origin headers and handle CORS
 * 2. Authenticate the API key's secret key or an OAuth access token
 * 3. Check rate limits
 * 4. Extract ServerContext from authenticated API key
 * 5. Create fresh MCP server instance with context in closures
 * 6. Connect to SSE transport
 * 7. Handle MCP protocol communication
 * 8. Discard server instance after request
 *
 * @param req - Next.js API request
 * @param res - Next.js API response
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
    validateMcpRequestSecurity(req, res);

    // Handle preflight OPTIONS request after request validation
    if (req.method === "OPTIONS") {
      res.status(200).end();
      return;
    }

    // Each tool authorizes its own action.
    const authResult = await authenticator.authenticate({
      headers: req.headers,
      allowInAppAgentKey: true,
      oauthResource: getMcpResource(),
    });

    if (!authResult.success) {
      throw authResult.error;
    }

    const ctx = authResult.context;
    const credential = requireMcpCredential(ctx.principal);
    const { orgId, projectId } = credential;
    const org = requireOrganization(ctx, orgId);

    addUserToSpan({
      userId: credential.userId,
      apiKeyId: credential.apiKeyId,
      publicKey: credential.publicKey,
      projectId,
      orgId,
      plan: org.plan,
    });
    getCurrentSpan()?.setAttribute(
      "mcp.auth.method",
      mcpAuthMethod(ctx.principal),
    );

    // Check if ingestion is suspended due to usage limits
    if (org.isIngestionSuspended) {
      throw new ForbiddenError(
        "Access suspended: Usage threshold exceeded. Please upgrade your plan.",
      );
    }

    // Rate limit MCP requests
    const rateLimitCheck =
      await RateLimitService.getInstance().rateLimitRequest(org, "public-api");

    if (rateLimitCheck?.isRateLimited()) {
      return rateLimitCheck.sendRestResponseIfLimited(res);
    }

    const credentialContext = await resolveMcpCredentialContext(req, {
      projectId,
      apiKeyId: credential.apiKeyId,
      isInAppAgentKey: credential.isInAppAgentKey,
    });
    const context: ServerContext = {
      projectId,
      orgId,
      userId: credential.userId,
      ...credentialContext,
      selectedToolsets: readSelectedToolsets(req.query),
      publicKey: credential.publicKey,
      plan: org.plan,
      rateLimitOverrides: org.rateLimitOverrides,
      accessAuditLogEnabled: org.accessAuditLogEnabled ?? false,
      userAgent: req.headers["user-agent"],
      auditRequest: getAuditRequestContext(
        req.headers,
        req.socket.remoteAddress,
      ),
      auth: recordedAs(ctx, credentialContext.apiKeyId),
    };

    logger.debug("MCP request authenticated", {
      method: req.method,
      projectId: context.projectId,
      orgId: context.orgId,
      userAgent: req.headers["user-agent"],
      contentType: req.headers["content-type"],
      accept: req.headers.accept,
    });

    // Builds a fresh server per request with the context captured in closures,
    // and routes the request by protocol era.
    await handleMcpRequest(context, req, res);
  } catch (error) {
    // Client-caused errors (bad Host/Origin header -> "Invalid Host header",
    // invalid input, auth failures) are expected, high-volume noise fired per
    // request by misconfigured or probing clients. Keep the detailed line at
    // debug for those (4xx) and reserve error level for genuine server faults.
    const isExpectedClientError =
      (error instanceof BaseError && error.httpCode < 500) ||
      isUserInputError(error) ||
      error instanceof ZodError;
    const errorMeta = {
      message: error instanceof Error ? error.message : "Unknown error",
    };
    if (isExpectedClientError) {
      logger.debug("MCP API route error", errorMeta);
    } else {
      logger.error("MCP API route error", errorMeta);
    }

    // Format error for user (never throw from handler)
    if (!res.headersSent) {
      const oauth = presentsOAuthAccessToken(req.headers.authorization);
      // A rejected OAuth token gets its own reason, not the API-key setup hint.
      const mcpError =
        oauth && error instanceof UnauthorizedError
          ? { code: ProtocolErrorCode.InvalidRequest, message: error.message }
          : formatErrorForUser(error);

      // Return appropriate HTTP status based on error type
      let status = 500;
      if (error instanceof BaseError) {
        // BaseError subclasses have their own httpCode (401, 403, 404, 409, 500, etc.)
        status = error.httpCode;
      } else if (isUserInputError(error) || error instanceof ZodError) {
        // User-caused errors (invalid input, validation failures)
        status = 400;
      }

      if (status === 401) {
        res.setHeader("WWW-Authenticate", authenticationChallenges(oauth));
      }

      res.status(status).json({
        error: mcpError.message,
        code: mcpError.code,
      });
    }
  }
}

/** authenticationChallenges tell a client to sign in with OAuth, found through the protected resource metadata, or to send Basic auth. */
function authenticationChallenges(oauthTokenRejected: boolean): string[] {
  const basic = 'Basic realm="Langfuse MCP"';
  if (!isOAuthServerEnabled()) return [basic];
  const error = oauthTokenRejected ? 'error="invalid_token", ' : "";
  return [
    `Bearer ${error}resource_metadata="${getMcpResourceMetadataUrl()}", scope="${MCP_SCOPES.join(" ")}"`,
    basic,
  ];
}

/** recordedAs names the key a caller's changes are audited under: a Halo automation run is recorded as its automation, not its temporary key. */
function recordedAs(
  auth: AuthorizationContext,
  apiKeyId: string,
): AuthorizationContext {
  const { principal } = auth;
  if (principal.kind !== "apiKey" || principal.apiKeyId === apiKeyId) {
    return auth;
  }
  return { ...auth, principal: { ...principal, auditApiKeyId: apiKeyId } };
}

/** McpCredential is what an MCP connection acts as, and the project its API key is bound to, if any. */
type McpCredential = {
  orgId: string;
  projectId?: string;
  apiKeyId: string;
  publicKey: string;
  userId?: string;
  isInAppAgentKey?: boolean;
};

/** requireMcpCredential admits an API key presented with its secret key, or an OAuth access token, which covers its organization. */
function requireMcpCredential(principal: Principal): McpCredential {
  if (principal.kind === "ephemeral" && principal.oauthGrant) {
    const { orgId } = principal.oauthGrant;
    const { apiKeyId, publicKey } = toApiAccessScope(principal, {
      orgId,
      projectId: null,
    });
    return { orgId, apiKeyId, publicKey, userId: principal.userId };
  }
  const key = requireSecretKeyPrincipal(principal);
  return {
    ...key.boundResource,
    apiKeyId: key.apiKeyId,
    publicKey: key.publicKey,
    isInAppAgentKey: key.isInAppAgentKey,
  };
}

/** requireSecretKeyPrincipal admits an API key presented with its secret key; a public key alone only grants score ingestion. */
function requireSecretKeyPrincipal(principal: Principal): ApiKeyPrincipal {
  if (principal.kind === "apiKey" && principal.presentation === "privateKey") {
    return principal;
  }
  throw new ForbiddenError(
    "Access denied: MCP requires an API key's secret key or an OAuth access token",
  );
}

/** requireOrganization returns the API key's organization from its authorization context. */
function requireOrganization(ctx: AuthorizationContext, orgId: string) {
  const org = getOrganization(ctx, orgId);
  if (org) return org;
  throw new ForbiddenError("Access denied: API key has no organization");
}

/** resolveMcpCredentialContext resolves the audited key identity and in-app agent access of an in-app agent key. */
async function resolveMcpCredentialContext(
  req: NextApiRequest,
  scope: Pick<ServerContext, "projectId" | "apiKeyId"> & {
    isInAppAgentKey?: boolean;
  },
): Promise<Pick<ServerContext, "apiKeyId" | "inAppAgent">> {
  const { projectId, apiKeyId, isInAppAgentKey } = scope;
  if (!isInAppAgentKey) return { apiKeyId };
  if (!apiKeyId) throw new ForbiddenError("Missing Halo credential identity.");
  if (!projectId) {
    throw new ForbiddenError("Halo credentials must be bound to a project.");
  }

  const interactiveKey = await prisma.apiKey.findFirst({
    where: { id: apiKeyId, projectId, createdByUserId: { not: null } },
    select: { id: true },
  });
  if (interactiveKey) {
    return { apiKeyId, inAppAgent: getInAppAgentContext(req, isInAppAgentKey) };
  }

  const run = await prisma.inAppAgentRun.findFirst({
    where: {
      projectId,
      mcpApiKeyId: apiKeyId,
      haloAutomationRun: { isNot: null },
    },
    select: {
      haloAutomationRun: {
        select: {
          id: true,
          automationId: true,
          automation: {
            select: {
              createdByUserId: true,
            },
          },
        },
      },
    },
  });
  const occurrence = run?.haloAutomationRun;
  if (!occurrence) {
    throw new ForbiddenError("The Halo automation credential is inactive.");
  }

  return {
    // Audit records use the durable automation identity, not the temporary key.
    apiKeyId: `halo-automation:${occurrence.automationId}`,
    inAppAgent: await getHaloAutomationContext(projectId, occurrence),
  };
}

async function getHaloAutomationContext(
  projectId: string,
  run: {
    id: string;
    automationId: string;
    automation: {
      createdByUserId: string | null;
    };
  },
): Promise<ServerContext["inAppAgent"]> {
  const getAllowedTools = () =>
    authorizeHaloAutomationTools(prisma, projectId, run.id);
  const allowedToolNames = await getAllowedTools();
  const ownerId = run.automation.createdByUserId;
  return {
    permissions: "automation",
    automationId: run.automationId,
    owner: ownerId
      ? await prisma.user.findUnique({
          where: { id: ownerId },
          select: { id: true, v4BetaEnabled: true },
        })
      : null,
    allowedToolNames,
    assertToolAccess: async (name) => {
      const allowedTools: ReadonlySet<string> = await getAllowedTools();
      if (!allowedTools.has(name)) {
        throw new ForbiddenError(
          "The Halo automation is not authorized for this tool.",
        );
      }
    },
  };
}

export function getInAppAgentContext(
  req: NextApiRequest,
  isInAppAgentKey: boolean | undefined,
): ServerContext["inAppAgent"] {
  if (isInAppAgentKey !== true) {
    return undefined;
  }

  const headerValue = req.headers[IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER];

  if (typeof headerValue !== "string") {
    return { permissions: "read" };
  }

  const parsedOverride = InAppAgentMcpRunOverrideSchema.safeParse(
    safeJsonParse(headerValue),
  );

  return parsedOverride.success
    ? {
        permissions: "tool-allowlist",
        allowedToolNames: parsedOverride.data.toolNames,
      }
    : { permissions: "read" };
}

/**
 * Enable body parsing for JSON-RPC messages
 * Streamable HTTP transport receives JSON-RPC via POST body
 */
export const config = {
  api: {
    bodyParser: {
      sizeLimit: "4.5mb",
    },
  },
};

/** ApiKeyPrincipal is the api-key variant of `Principal`. */
type ApiKeyPrincipal = Extract<Principal, { kind: "apiKey" }>;
