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
import {
  type McpConnectionContext,
  type ServerContext,
} from "@/src/features/mcp/types";
import { type ServerContext } from "@/src/features/mcp/types";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import { addUserToSpan, logger } from "@langfuse/shared/src/server";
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
import { authenticator } from "@/src/features/apiKey/authenticator";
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
} from "@/src/features/oauth/server/config";
import { MCP_SCOPES } from "@/src/features/oauth/scopes";
import { prisma } from "@langfuse/shared/src/db";
import { authorizeHaloAutomationTools } from "@langfuse/shared/in-app-agent/server/automationExecution";

/**
 * MCP API Route Handler
 *
 * Handles MCP protocol requests using Streamable HTTP (SSE) transport.
 *
 * Request flow:
 * 1. Validate Host/Origin headers and handle CORS
 * 2. Authenticate request using BasicAuth (Public Key:Secret Key) or an OAuth access token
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
      allowOrgWideOAuth: true,
    });

    if (!authResult.success) {
      throw authResult.error;
    }

    // MCP takes a secret key resolved to a project, or an OAuth access
    // token. A token that names no project in the URL or a header covers its
    // organization, and each tool call names its project. Public keys and
    const isOAuth = ctx.principal.kind === "oauth";
    const isProjectSecretKey =
      ctx.principal.kind === "apiKey" &&
      ctx.principal.presentation === "privateKey";
    if (!(isProjectSecretKey || isOAuth) || (!scope.projectId && !isOAuth)) {
        "Access denied: MCP requires a project-scoped API key with BasicAuth or an OAuth access token",
    const ctx = authResult.context;
    const org = requireOrganization(ctx, orgId);

    addUserToSpan({
      projectId: scope.projectId ?? undefined,
      projectId,
      orgId,
      plan: org.plan,
    });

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

    const context: McpConnectionContext = {
      projectId: scope.projectId ?? undefined,
      userId: ctx.principal.kind === "oauth" ? ctx.principal.userId : undefined,
    const credentialContext = await resolveMcpCredentialContext(req, {
      projectId,
    });
    const context: ServerContext = {
      projectId,
      orgId,
      ...credentialContext,
      selectedToolsets: readSelectedToolsets(req.query),
      plan: org.plan,
      rateLimitOverrides: org.rateLimitOverrides,
      accessAuditLogEnabled: org.accessAuditLogEnabled ?? false,
      userAgent: req.headers["user-agent"],
      auditRequest: getAuditRequestContext(
        req.headers,
        req.socket.remoteAddress,
      ),
      auth: ctx,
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

      // The challenge is how a client learns to sign in with OAuth, through
      // the protected resource metadata, or to send Basic auth.
      if (status === 401) {
        const basic = 'Basic realm="Langfuse MCP"';
        res.setHeader(
          "WWW-Authenticate",
          isOAuthServerEnabled()
            ? [
                `Bearer ${oauth ? 'error="invalid_token", ' : ""}resource_metadata="${getMcpResourceMetadataUrl()}", scope="${MCP_SCOPES.join(" ")}"`,
                basic,
              ]
            : basic,
        );
      }

      res.status(status).json({
        error: mcpError.message,
        code: mcpError.code,
      });
    }
  }
}

/** requireSecretKeyPrincipal admits an API key presented with its secret key; a public key alone only grants score ingestion. */
function requireSecretKeyPrincipal(principal: Principal): ApiKeyPrincipal {
  if (principal.kind === "apiKey" && principal.presentation === "privateKey") {
    return principal;
  }
  throw new ForbiddenError(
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
