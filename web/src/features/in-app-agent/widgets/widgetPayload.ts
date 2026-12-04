import { type WidgetPayload } from "@/src/features/mcp/core/widget-payload";

/** The Langfuse MCP tool whose results the drawer renders as a chart. */
export const IN_APP_AGENT_RENDER_WIDGET_TOOL_NAME = "langfuse_renderWidget";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The chart payload of a `renderWidget` result: its `_meta.widget`, which the
 * model never sees (the worker strips result `_meta` from model output and
 * replay) but the persisted tool result keeps for the drawer.
 */
export function readWidgetPayload(result: unknown): WidgetPayload | undefined {
  if (!isRecord(result) || result.isError === true || !isRecord(result._meta)) {
    return undefined;
  }

  const widget = result._meta.widget;
  return isRecord(widget) &&
    typeof widget.chartType === "string" &&
    Array.isArray(widget.rows)
    ? (widget as WidgetPayload)
    : undefined;
}

/** {@link readWidgetPayload} for a tool result as the drawer holds it: a JSON string. */
export function readWidgetPayloadFromToolResult(
  result: string | undefined,
): WidgetPayload | undefined {
  if (!result?.includes('"_meta"')) {
    return undefined;
  }

  try {
    return readWidgetPayload(JSON.parse(result) as unknown);
  } catch {
    return undefined;
  }
}

/** The arguments of a tool call as the drawer holds them: a JSON string. */
export function parseToolArguments(
  args: string,
): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(args) as unknown;
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}
