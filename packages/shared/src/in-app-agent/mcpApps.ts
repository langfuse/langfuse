import { EventType } from "@ag-ui/core";
import { z } from "zod";

import type { AgUiCustomEvent, AgUiEvent } from "./schema";

/**
 * MCP Apps (https://github.com/modelcontextprotocol/ext-apps) in Halo.
 *
 * An MCP App is a tool whose definition points at a `ui://` resource. The
 * worker keeps the app-facing parts of such a call (the tool input and the
 * full result, `_meta` included) out of the transcript and persists them as a
 * render-only CUSTOM event next to the tool result. The drawer reads those
 * events to host the app in a sandboxed iframe. The model never sees them:
 * the message accumulators skip CUSTOM rows, so replay is unchanged.
 */

/** Persisted in transcripts like the approval events; do not rename. */
export const IN_APP_AGENT_MCP_APP_RESULT_EVENT_NAME = "langfuse_mcp_app_result";

/** `_meta` keys a tool definition announces its UI resource with. */
const UI_META_KEY = "ui";
const LEGACY_RESOURCE_URI_META_KEY = "ui/resourceUri";

/**
 * MCP servers whose apps Halo can host. The drawer proxies resource reads and
 * app tool calls to these servers only; see the web `mcpApps` service.
 */
export const InAppAgentMcpAppServerSchema = z.enum(["langfuse"]);
export type InAppAgentMcpAppServer = z.infer<
  typeof InAppAgentMcpAppServerSchema
>;

export const InAppAgentMcpAppToolResultSchema = z
  .object({
    content: z.array(z.record(z.string(), z.unknown())).default([]),
    structuredContent: z.record(z.string(), z.unknown()).optional(),
    _meta: z.record(z.string(), z.unknown()).optional(),
    isError: z.boolean().optional(),
  })
  .strip();

export type InAppAgentMcpAppToolResult = z.infer<
  typeof InAppAgentMcpAppToolResultSchema
>;

export const InAppAgentMcpAppResultSchema = z.object({
  toolCallId: z.string().min(1),
  /** The prefixed name the model called, e.g. `langfuse_renderWidget`. */
  toolName: z.string().min(1),
  server: InAppAgentMcpAppServerSchema,
  /** The tool's name on its MCP server, e.g. `renderWidget`. */
  serverToolName: z.string().min(1),
  resourceUri: z.string().startsWith("ui://"),
  toolInput: z.record(z.string(), z.unknown()),
  result: InAppAgentMcpAppToolResultSchema,
});

export type InAppAgentMcpAppResult = z.infer<
  typeof InAppAgentMcpAppResultSchema
>;

export function buildInAppAgentMcpAppResultEvent(
  app: InAppAgentMcpAppResult,
): AgUiCustomEvent {
  return {
    type: EventType.CUSTOM,
    name: IN_APP_AGENT_MCP_APP_RESULT_EVENT_NAME,
    toolCallId: app.toolCallId,
    value: app,
  };
}

export function parseInAppAgentMcpAppResultEvent(
  event: AgUiEvent,
): InAppAgentMcpAppResult | undefined {
  if (
    event.type !== EventType.CUSTOM ||
    event.name !== IN_APP_AGENT_MCP_APP_RESULT_EVENT_NAME
  ) {
    return undefined;
  }

  const parsed = InAppAgentMcpAppResultSchema.safeParse(event.value);
  return parsed.success ? parsed.data : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The `ui://` resource a tool definition's `_meta` points at, read from
 * `_meta.ui.resourceUri` or the flat key older servers set.
 */
export function getMcpAppResourceUri(meta: unknown): string | undefined {
  if (!isRecord(meta)) {
    return undefined;
  }

  const ui = meta[UI_META_KEY];
  const uri = isRecord(ui)
    ? ui.resourceUri
    : meta[LEGACY_RESOURCE_URI_META_KEY];

  return typeof uri === "string" && uri.startsWith("ui://") ? uri : undefined;
}

/**
 * Whether a tool definition's `_meta` hides the tool from the model
 * (`ui.visibility` without `"model"`). Such tools are only callable by apps.
 */
export function isMcpAppOnlyTool(meta: unknown): boolean {
  if (!isRecord(meta) || !isRecord(meta[UI_META_KEY])) {
    return false;
  }

  const visibility = (meta[UI_META_KEY] as Record<string, unknown>).visibility;
  return Array.isArray(visibility) && !visibility.includes("model");
}

/** Whether a value has the MCP `CallToolResult` shape (a `content` array). */
export function isMcpCallToolResult(
  value: unknown,
): value is Record<string, unknown> & { content: unknown[] } {
  return isRecord(value) && Array.isArray(value.content);
}

/**
 * A `CallToolResult` as the model may see it. MCP Apps servers put data meant
 * only for the app in `_meta` (e.g. a chart's rows); hosts keep it from the
 * model. Applied to every MCP result, not only app tools.
 */
export function toModelVisibleMcpToolResult<T>(result: T): T {
  if (!isMcpCallToolResult(result) || !("_meta" in result)) {
    return result;
  }

  const { _meta: _omitted, ...visible } = result;
  return visible as T;
}

/**
 * The same for a persisted tool result string: a JSON `CallToolResult` loses
 * its `_meta`, anything else is returned unchanged.
 */
export function toModelVisibleMcpToolResultContent(content: string): string {
  if (!content.includes('"_meta"')) {
    return content;
  }

  try {
    const parsed = JSON.parse(content) as unknown;
    if (!isMcpCallToolResult(parsed) || !("_meta" in parsed)) {
      return content;
    }

    return JSON.stringify(toModelVisibleMcpToolResult(parsed));
  } catch {
    return content;
  }
}

/**
 * The app-facing result of an app tool call. Mastra's MCP tools return the
 * whole `CallToolResult`, unless it has `structuredContent`, which they return
 * alone; that case is wrapped back into a result.
 */
export function toInAppAgentMcpAppToolResult(
  output: unknown,
): InAppAgentMcpAppToolResult | undefined {
  if (isMcpCallToolResult(output)) {
    const parsed = InAppAgentMcpAppToolResultSchema.safeParse(output);
    return parsed.success ? parsed.data : undefined;
  }

  if (isRecord(output)) {
    return {
      content: [{ type: "text", text: JSON.stringify(output) }],
      structuredContent: output,
    };
  }

  return undefined;
}
