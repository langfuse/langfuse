import { BaseError } from "@langfuse/shared";
import {
  addUserToSpan,
  ClickHouseResourceError,
  instrumentAsync,
} from "@langfuse/shared/src/server";
import { SpanKind, type Span } from "@opentelemetry/api";
import { isInputRequiredResult } from "@modelcontextprotocol/server";
import { ZodError } from "zod";

import type { Principal } from "@/src/features/auth/policy/types";
import { StructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";

import { isUserInputError, McpQueryCooldownError } from "./errors";
import type { ServerContext } from "../types";

type McpToolAttribute = string | number | boolean;

/** mcpAuthMethod is how an MCP caller signed in: an OAuth access token, the in-app agent's key, or an API key. */
export function mcpAuthMethod(principal: Principal): string {
  switch (principal.kind) {
    case "apiKey":
      return principal.isInAppAgentKey ? "in_app_agent" : "api_key";
    case "ephemeral":
      return principal.oauthGrant ? "oauth" : "ephemeral";
    default:
      return principal.kind;
  }
}

export const runMcpTool = async <TResult>({
  spanName,
  context,
  attributes,
  fn,
}: {
  spanName: string;
  context: ServerContext;
  attributes?: Record<string, McpToolAttribute | undefined>;
  fn: (span: Span) => Promise<TResult>;
}): Promise<TResult> =>
  instrumentAsync(
    { name: spanName, spanKind: SpanKind.INTERNAL },
    async (span) => {
      addUserToSpan(
        {
          userId: context.userId,
          projectId: context.projectId,
          orgId: context.orgId,
          apiKeyId: context.apiKeyId,
        },
        span,
      );
      span.setAttribute(
        "mcp.auth.method",
        mcpAuthMethod(context.auth.principal),
      );

      span.setAttributes({
        ...(context.userAgent ? { user_agent: context.userAgent } : {}),
        ...(context.inAppAgent?.permissions === "automation"
          ? { "langfuse.halo_automation.id": context.inAppAgent.automationId }
          : {}),
        ...Object.fromEntries(
          Object.entries(attributes ?? {}).filter(
            (entry): entry is [string, McpToolAttribute] =>
              entry[1] !== undefined,
          ),
        ),
      });

      try {
        const result = await fn(span);
        // Asking the client for input is a normal round, not a failure.
        span.setAttribute(
          "mcp.outcome",
          isInputRequiredResult(result) ? "input_required" : "success",
        );
        return result;
      } catch (error) {
        if (error instanceof McpQueryCooldownError) {
          span.setAttribute("mcp.outcome", "throttled");
          span.setAttribute("mcp.retry_after_seconds", error.retryAfterSeconds);
          throw error;
        }

        // Keep telemetry aligned with formatErrorForUser: resource limits
        // return actionable query guidance, not an unexpected server failure.
        // Response validators should wrap schema drift in a server-side BaseError.
        const isRequestError =
          error instanceof ZodError ||
          error instanceof ClickHouseResourceError ||
          isUserInputError(error) ||
          (error instanceof BaseError && error.httpCode < 500);

        span.setAttribute(
          "mcp.outcome",
          isRequestError ? "request_error" : "server_error",
        );

        // Expose the error cause on the span so trace analyses can group by
        // cause instead of a single error class name.
        if (error instanceof BaseError) {
          span.setAttribute("mcp.error.http_code", error.httpCode);
        }
        if (error instanceof StructuredPublicApiError) {
          span.setAttribute("mcp.error.code", error.code);
        }
        throw error;
      }
    },
  );
