/**
 * MCP (Model Context Protocol) Server API Endpoint
 *
 * This endpoint implements the MCP protocol for Langfuse, enabling AI assistants
 * like Claude Desktop and Cursor to directly query, create, and manage Langfuse prompts.
 *
 * Architecture:
 * - Stateless per-request pattern (fresh server instance per request)
 * - Streamable HTTP transport, serving 2025-era clients and 2026-07-28 clients
 * - BasicAuth using Langfuse API keys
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
 * Authentication: the API key's secret key, as BasicAuth (Project ID:Secret Key)
 * or Bearer. Organization keys are not bound to a project; their tool calls
 * pass `projectId`, and each call is authorized against that project.
 * Resources: Added in LF-1928
 * Tools: Added in LF-1929
 */

import { type NextApiRequest, type NextApiResponse } from "next";
import { handleMcpRequest } from "@/src/features/mcp/server/transport";
import { validateMcpRequestSecurity } from "@/src/features/mcp/server/security";
import { formatErrorForUser } from "@/src/features/mcp/core/error-formatting";
import { type McpConnection } from "@/src/features/mcp/types";
import { type Principal } from "@/src/features/auth/policy/types";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import { addUserToSpan, logger } from "@langfuse/shared/src/server";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";
import { BaseError, ForbiddenError, safeJsonParse } from "@langfuse/shared";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { ZodError } from "zod";
import { isUserInputError } from "@/src/features/mcp/core/errors";
import { IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER } from "@langfuse/shared/in-app-agent";
import { InAppAgentMcpRunOverrideSchema } from "@langfuse/shared/in-app-agent/server/mcpPolicy";

/**
 * MCP API Route Handler
 *
 * Handles MCP protocol requests using Streamable HTTP (SSE) transport.
 *
 * Request flow:
 * 1. Validate Host/Origin headers and handle CORS
 * 2. Authenticate the API key's secret key
 * 3. Check rate limits
 * 4. Build the McpConnection from the authenticated API key; each tool call
 *    resolves and authorizes its project (see resolveToolContext)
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

    // Each tool call authorizes its own action on its own project.
    const authResult = await authenticator.authenticate({
      headers: req.headers,
      allowInAppAgentKey: true,
    });

    if (!authResult.success) {
      throw authResult.error;
    }

    const auth = authResult.context;
    const principal = requireSecretKeyPrincipal(auth.principal);

    const { orgId, projectId: boundProjectId } = principal.boundResource;
    const org = principal.organizations.find((o) => o.orgId === orgId);

    addUserToSpan({
      apiKeyId: principal.apiKeyId,
      publicKey: principal.publicKey,
      projectId: boundProjectId,
      orgId,
      plan: org?.plan,
    });

    // Check if ingestion is suspended due to usage limits
    if (org?.isIngestionSuspended) {
      throw new ForbiddenError(
        "Access suspended: Usage threshold exceeded. Please upgrade your plan.",
      );
    }

    // Rate limit MCP requests
    const rateLimitCheck =
      await RateLimitService.getInstance().rateLimitRequest(auth, "public-api");

    if (rateLimitCheck?.isRateLimited()) {
      return rateLimitCheck.sendRestResponseIfLimited(res);
    }

    // In-app-agent keys need a run override for mutating tools; read-only
    // tools remain available without it via their MCP readOnlyHint annotation.
    const connection: McpConnection = {
      auth,
      apiKeyId: principal.apiKeyId,
      publicKey: principal.publicKey,
      boundProjectId,
      userAgent: req.headers["user-agent"],
      auditRequest: getAuditRequestContext(
        req.headers,
        req.socket.remoteAddress,
      ),
      inAppAgent: getInAppAgentContext(req, principal.isInAppAgentKey),
    };

    logger.debug("MCP request authenticated", {
      method: req.method,
      boundProjectId,
      orgId,
      userAgent: req.headers["user-agent"],
      contentType: req.headers["content-type"],
      accept: req.headers.accept,
    });

    // Builds a fresh server per request with the context captured in closures,
    // and routes the request by protocol era.
    await handleMcpRequest(connection, req, res);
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
      const mcpError = formatErrorForUser(error);

      // Return appropriate HTTP status based on error type
      let status = 500;
      if (error instanceof BaseError) {
        // BaseError subclasses have their own httpCode (401, 403, 404, 409, 500, etc.)
        status = error.httpCode;
      } else if (isUserInputError(error) || error instanceof ZodError) {
        // User-caused errors (invalid input, validation failures)
        status = 400;
      }

      // The MCP server has no OAuth discovery, so the challenge header is how
      // a client learns that it must send Basic auth.
      if (status === 401) {
        res.setHeader("WWW-Authenticate", 'Basic realm="Langfuse MCP"');
      }

      res.status(status).json({
        error: mcpError.message,
        code: mcpError.code,
      });
    }
  }
}

type ApiKeyPrincipal = Extract<Principal, { kind: "apiKey" }>;

/** requireSecretKeyPrincipal admits an API key presented with its secret key; a public key alone only grants score ingestion. */
function requireSecretKeyPrincipal(principal: Principal): ApiKeyPrincipal {
  if (principal.kind === "apiKey" && principal.presentation === "privateKey") {
    return principal;
  }
  throw new ForbiddenError(
    "Access denied: MCP requires an API key's secret key",
  );
}

export function getInAppAgentContext(
  req: NextApiRequest,
  isInAppAgentKey: boolean | undefined,
): McpConnection["inAppAgent"] {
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
