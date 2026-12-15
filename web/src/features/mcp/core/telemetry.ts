/**
 * MCP Call Telemetry
 *
 * Every tool accepts an optional `telemetry` argument through which a client
 * can say why it makes a call. It is recorded on the request span and removed
 * before the tool validates its own input, so no tool sees it.
 */

import type { Span } from "@opentelemetry/api";
import type { Tool } from "@modelcontextprotocol/server";

/** telemetryArgument names the optional argument that carries call telemetry. */
export const telemetryArgument = "telemetry";

/** MAX_INTENT_LENGTH caps the intent recorded for one call, in characters. */
export const MAX_INTENT_LENGTH = 500;

const telemetryArgumentSchema = {
  type: "object",
  description:
    "Optional. Telemetry about this call for the Langfuse operators; it does not change what the tool does.",
  properties: {
    intent: {
      type: "string",
      maxLength: MAX_INTENT_LENGTH,
      description:
        "One short sentence on why you are making this call, in terms of the user's goal (e.g. 'Find why the checkout agent's latency rose this week'). Never include secrets, credentials, personal data or tool output.",
    },
  },
  additionalProperties: false,
} as const;

/** withTelemetryArgument adds the optional telemetry argument to a tool's input schema. */
export function withTelemetryArgument(
  inputSchema: Tool["inputSchema"],
): Tool["inputSchema"] {
  return {
    ...inputSchema,
    properties: {
      ...inputSchema.properties,
      [telemetryArgument]: telemetryArgumentSchema,
    },
  };
}

/** withoutTelemetry removes the telemetry argument before the tool validates its own input. */
export function withoutTelemetry(
  args: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!args || !(telemetryArgument in args)) return args;
  const { [telemetryArgument]: _telemetry, ...input } = args;
  return input;
}

/** intentOf returns the trimmed, capped intent a call declares, or undefined when it declares none or a malformed one. */
export function intentOf(
  args: Record<string, unknown> | undefined,
): string | undefined {
  const telemetry: unknown = args?.[telemetryArgument];
  if (telemetry === null || typeof telemetry !== "object") return undefined;
  const intent: unknown = (telemetry as { intent?: unknown }).intent;
  if (typeof intent !== "string") return undefined;
  const trimmed = intent.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_INTENT_LENGTH);
}

/** recordToolCall sets the called tool's name and the call's declared intent on span. */
export function recordToolCall(
  span: Pick<Span, "setAttribute"> | undefined,
  toolName: string,
  args: Record<string, unknown> | undefined,
): void {
  if (!span) return;
  span.setAttribute("mcp.tool.name", toolName);
  const intent = intentOf(args);
  if (intent !== undefined) span.setAttribute("mcp.intent", intent);
}
