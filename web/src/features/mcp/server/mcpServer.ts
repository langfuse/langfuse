/**
 * MCP Server Instance
 *
 * Main MCP server configuration and initialization.
 * Implements stateless per-request server pattern.
 *
 * Key principles:
 * - Fresh server instance per request
 * - Context captured in closures (no session storage)
 * - Tools dynamically loaded from registry
 * - Server discarded after request completes
 */

import {
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  isInputRequiredResult,
  type ClientCapabilities,
  type ServerContext as McpRequestContext,
} from "@modelcontextprotocol/server";
import { isProductFeedbackAvailable } from "@/src/features/feedback/server/FeedbackService";
import { InvalidRequestError } from "@langfuse/shared";
import type { ProjectAction } from "@langfuse/shared/rbac";
import { authorizeProject } from "@/src/features/rbac/authorize";
import { formatErrorForUser } from "../core/error-formatting";
import type { AuthorizedServerContext, ServerContext } from "../types";
import {
  canCallTool,
  getEnabledTool,
  getEnabledTools,
  projectIdArgument,
  skipsAuthz,
  type RegisteredTool,
} from "./tools";
import {
  clientMayRenderApps,
  isAppTool,
  isAppToolResult,
  MCP_APPS_EXTENSION,
} from "../core/mcp-app";
import { contextWithLangfuseProps, logger } from "@langfuse/shared/src/server";
import { context as otelContext } from "@opentelemetry/api";
import { langfuseSkills } from "@/src/features/mcp/server/skills/resources";
import { registerWidgetAppResource } from "@/src/features/mcp/server/apps/resources";

const MCP_SERVER_NAME = "langfuse";

// This MCP server is self-describing. Clients should dynamically inspect available tools and schemas.
// Tool availability and schemas may evolve over time, including the addition, removal, or modification of tools and fields.
// Clients are expected to tolerate schema changes and refresh capabilities dynamically.
const MCP_SERVER_VERSION = "0.4.0-unstable";
const MCP_SERVER_INSTRUCTIONS = [
  "Use this server for project-scoped Langfuse data and actions such as prompts, datasets, scores, comments, metrics, observations etc.",
  "Inspect the available tools and their schemas dynamically; do not assume a fixed tool list.",
  "Dashboard widget writes accept only the current definition contract (schemaVersion, kind, config), not classic view/metrics/chartType bodies. Read getDashboardWidgetGuide before authoring: it includes Markdown sections, named formula-only comparisons using filtered queries when a breakdown is restricted, and backend query limits. Re-read tool schemas after a validation error rather than repeating an old request format.",
  "For conceptual Langfuse product guidance, SDK/API documentation, instrumentation help, or prompt-migration guidance, prefer the Langfuse docs MCP server or installed Langfuse agent skills when they are available.",
  "Discover bundled Langfuse skills with skills/list, retrieve metadata with skills/get, and read skill files with resources/read.",
];
const MCP_FEEDBACK_INSTRUCTION =
  "To send feedback about Langfuse skills, MCP tools, CLI, docs, or public API, ask the user for permission and show the exact feedback payload; if they want a reply, include only an email address they explicitly provide in the feedback text; exclude secrets, customer/project data, trace payloads, and unrelated context, then call submitFeedback.";

/** @internal */
export const getMcpServerInstructions = (): string =>
  isProductFeedbackAvailable()
    ? [...MCP_SERVER_INSTRUCTIONS, MCP_FEEDBACK_INSTRUCTION].join("\n")
    : MCP_SERVER_INSTRUCTIONS.join("\n");

/**
 * Create and configure the MCP server instance.
 *
 * Creates a fresh MCP server for each request with context captured in closures.
 * This follows the stateless pattern where no server state persists between requests.
 *
 * Tools come from the feature modules listed in `tools.ts`.
 *
 * @param context - Server context from authenticated request (captured in closures)
 * @param clientCapabilities - Capabilities the request declared, if any;
 *   decides whether MCP App tools and their resources are offered
 * @returns Configured MCP Server instance
 *
 * @example
 * // In API route:
 * const server = await createMcpServer(context);
 * await server.connect(transport);
 * // ... handle request ...
 * // Server discarded after request
 */
export async function createMcpServer(
  context: ServerContext,
  clientCapabilities?: ClientCapabilities,
): Promise<McpServer> {
  const server = new McpServer(
    {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        // Each request gets a fresh instance and nothing publishes change
        // events, so no list-changed notification is ever sent. Advertising
        // them would have 2026-07-28 clients hold a subscriptions/listen
        // response open until they disconnect.
        tools: { listChanged: false },
        resources: { listChanged: false },
        extensions: MCP_APPS_EXTENSION,
      },
      instructions: getMcpServerInstructions(),
      // A stateless 2025-era request carries no client capabilities (those
      // are only declared in `initialize`), so there is nothing to check a
      // server-to-client prompt against; tools never ask for input there.
      inputRequired: { legacyShim: false },
    },
  );

  const skillCatalog = await langfuseSkills;
  skillCatalog.attach(server);
  if (clientMayRenderApps(clientCapabilities)) {
    registerWidgetAppResource(server);
  }

  // Tools keep their own handlers on the underlying low-level server.
  server.server.registerCapabilities({ tools: {} });

  // ListTools handler - dynamically load from registry
  server.server.setRequestHandler("tools/list", async () => {
    // Protocol fields only: `action` is for the server's permission check.
    const definitions = (await getEnabledTools(context)).map(
      ({ definition }) => ({
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema,
        annotations: definition.annotations,
        _meta: definition._meta,
      }),
    );
    // The in-app agent renders app tool results natively from their `_meta`.
    const tools =
      context.inAppAgent || clientMayRenderApps(clientCapabilities)
        ? definitions
        : definitions.filter((definition) => !isAppTool(definition));

    logger.debug("MCP ListTools", {
      projectId: context.projectId,
      toolCount: tools.length,
      toolNames: tools.map((t) => t.name),
    });

    return { tools };
  });

  // CallTool handler - route to registered tool handlers
  server.server.setRequestHandler(
    "tools/call",
    withFormattedErrors(async (request, ctx) => {
      const { name, arguments: args } = request.params;

      logger.debug("MCP CallTool", {
        projectId: context.projectId,
        toolName: name,
      });

      // Tools of disabled features and tools the context may not call fail the
      // same way as absent tools.
      const registeredTool = await getEnabledTool(name, context);

      if (!registeredTool || !canCallTool(registeredTool, context)) {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `Unknown tool: ${name}`,
        );
      }

      const call = prepareToolCall(registeredTool, context, args, ctx);

      // Execute handler with context
      // Handler validates input; errors are formatted only at this boundary.
      const clickHouseCtx = contextWithLangfuseProps({
        projectId: call.projectId,
        apiKeyId: context.apiKeyId,
        clickhouse: {
          surface: "mcp",
          route: name,
        },
      });
      try {
        const result = await otelContext.with(clickHouseCtx, call.run);

        if (isInputRequiredResult(result)) return result;

        if (isAppToolResult(result)) {
          return {
            content: [{ type: "text", text: result.text }],
            _meta: result.meta,
          };
        }

        return {
          content: [
            {
              type: "text",
              text:
                typeof result === "string"
                  ? result
                  : JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (error) {
        const { message } = formatErrorForUser(error);
        return {
          content: [{ type: "text", text: message }],
          isError: true,
        };
      }
    }),
  );

  return server;
}

/** withFormattedErrors reports what a request handler throws as an MCP protocol error, formatted for the user. */
function withFormattedErrors<TArgs extends unknown[], TResult>(
  handler: (...args: TArgs) => Promise<TResult>,
): (...args: TArgs) => Promise<TResult> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof ProtocolError) throw error;
      const { code, message } = formatErrorForUser(error);
      throw new ProtocolError(code, message);
    }
  };
}

/** prepareToolCall authorizes a tool call and returns the project it runs in and how to run it. */
function prepareToolCall(
  tool: RegisteredTool,
  context: ServerContext,
  args: Record<string, unknown> | undefined,
  mcpRequest: McpRequestContext,
): { projectId: string | undefined; run: () => Promise<unknown> } {
  if (skipsAuthz(tool)) {
    return {
      projectId: context.projectId,
      run: () => tool.handler(args, context, mcpRequest),
    };
  }
  const authorized = assertToolAuthorized(
    tool.definition.action,
    context,
    args,
  );
  return {
    projectId: authorized.projectId,
    run: () => tool.handler(withoutProjectId(args), authorized, mcpRequest),
  };
}

/** assertToolAuthorized authorizes action in the call's project and returns the context the tool runs in. */
function assertToolAuthorized(
  action: ProjectAction,
  context: ServerContext,
  args: Record<string, unknown> | undefined,
): AuthorizedServerContext {
  const projectId = requireProjectId(context, args);
  const decision = authorizeProject(context.auth, action, projectId);
  if (!decision.success) throw decision.error;
  return { ...context, projectId };
}

/** requireProjectId returns the projectId a call names, else the key's own project. */
function requireProjectId(
  context: ServerContext,
  args: Record<string, unknown> | undefined,
): string {
  const requested = args?.[projectIdArgument];
  if (requested !== undefined && !isNonEmptyString(requested)) {
    throw new InvalidRequestError("`projectId` must be a non-empty string.");
  }
  const projectId = requested ?? context.projectId;
  if (projectId) return projectId;
  throw new InvalidRequestError(
    "This API key is not bound to a project. Pass `projectId`, or call `listProjects` to find one.",
  );
}

/** isNonEmptyString reports whether value is a non-empty string. */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** withoutProjectId removes the projectId argument before the tool validates its own input. */
function withoutProjectId(
  args: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!args || !(projectIdArgument in args)) return args;
  const { [projectIdArgument]: _projectId, ...input } = args;
  return input;
}

/** @internal */
export const __test = { assertToolAuthorized };
