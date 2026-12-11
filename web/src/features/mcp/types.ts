import type { AuditRequestContext } from "@langfuse/shared";
import type { ApiAccessScope } from "@langfuse/shared/src/server";

import type { AuthorizationContext } from "@/src/features/auth/policy/types";
import type { McpToolName } from "./server/tools";
import type { McpToolset } from "./server/toolsets";
import type { TasksExtension } from "@modelcontextprotocol/server/ext/tasks";

/**
 * MCP (Model Context Protocol) Server Types
 *
 * Type definitions for the Langfuse MCP server implementation.
 * Following stateless design pattern from Sentry MCP server.
 */

/**
 * Server context captured from authenticated request.
 * Stateless design - all context from request, no session storage.
 *
 * SECURITY & COMPLIANCE:
 *
 * Audit Logging: All mutating operations must create audit log entries
 * using @/src/features/audit-logs/auditLog
 *
 * PII Protection: userId is PII - use sanitized logging
 *
 * RBAC: Each tool authorizes its action against `auth` before operating
 *
 * Rate Limiting: Use RateLimitService from public API
 *
 * @see /web/src/features/public-api/server/apiAuth.ts - Auth patterns
 * @see /web/src/features/audit-logs/auditLog.ts - Audit logging
 * @see /web/src/features/rbac/README.md - RBAC patterns
 */
export interface ServerContext {
   * The project a tool call runs against: the API key's project, the one the
   * connection pins, or the one the call names.
  projectId?: string;

  /** Organization ID from authenticated API key */
  orgId: string;

  /** User ID from authenticated user (optional for API key auth) */
  userId?: string;

  /** API Key ID for audit logging */
  apiKeyId: string;

  /** Public key used for authentication */
  publicKey: string;

  /** Billing plan of the organization, for plan-based rate limiting */
  plan: ApiAccessScope["plan"];

  /** Org-level rate limit overrides from the cloud config */
  rateLimitOverrides: ApiAccessScope["rateLimitOverrides"];

  /** The org's opt-in for read-access audit events */
  accessAuditLogEnabled: ApiAccessScope["accessAuditLogEnabled"];

  /** User agent from the MCP client's HTTP request */
  userAgent?: string;

  /** Client IP, User-Agent and request id stored on access audit events */
  auditRequest?: AuditRequestContext;

  /** In-app-agent-specific MCP authorization state. */
  inAppAgent?: InAppAgentContext;

  /** The tasks extension this request's server serves, when an enabled feature has task kinds. */
  tasksExtension?: TasksExtension;

  /** The toolsets the client selected in the connection URL; absent lists every tool. */
  selectedToolsets?: ReadonlySet<McpToolset>;

  /** The API key's policy-core context that every tool call is authorized against */
  auth: AuthorizationContext;
}

/**
 * The context of a connection, before a tool call picks its project. A
 * project API key or a pinned OAuth connection (`?projectId=` or the
 * `langfuse-project-id` header) fixes `projectId`; an OAuth token that covers
 * an organization leaves it unset, and each tool call names its project.
 */
export type McpConnectionContext = Omit<ServerContext, "projectId"> & {
  projectId?: string;
};
/** AuthorizedServerContext is a ServerContext whose tool call was authorized in projectId. */
export type AuthorizedServerContext = ServerContext & { projectId: string };

/** In-app agent MCP access is read-only unless a prior approval mints a mutating-tool allowlist. */
type InAppAgentContext =
  | {
      permissions: "automation";
      automationId: string;
      owner: { id: string; v4BetaEnabled: boolean } | null;
      assertToolAccess: (name: string) => Promise<void>;
      allowedToolNames: ReadonlySet<McpToolName>;
    }
  | {
      permissions: "read";
    }
  | {
      permissions: "tool-allowlist";
      allowedToolNames: McpToolName[];
    };
