import { EventType } from "@ag-ui/core";

import {
  IN_APP_AGENT_SILENT_MCP_OUTPUT_MESSAGE,
  IN_APP_AGENT_SILENT_MCP_OUTPUT_TYPE,
} from "../constants";
import type { AgUiEvent } from "../schema";
import { parseJsonPrioritised } from "../../utils/json";
import type { InAppAgentLangfuseMcpToolName } from "../toolPolicies";
import { isRecord } from "./toolErrors";

export type SilentInAppAgentMcpToolOutput = {
  type: typeof IN_APP_AGENT_SILENT_MCP_OUTPUT_TYPE;
  output: unknown;
  toolCallId?: string;
  toolName?: string;
};

export type CompletedInAppAgentMcpToolCall = {
  toolCallId: string;
  toolName: string;
  request: unknown;
  response: unknown;
  error: string | null;
  createdAt: Date;
};

export const getInAppAgentSilentMcpOutputFilePath = (
  toolName: string,
  toolCallId: string,
) => `tool_calls/${toolName}_${toolCallId}.json`;

export const getInAppAgentSilentMcpOutputMessage = (
  toolName: string,
  toolCallId: string,
) =>
  `Output saved to /workspace/${getInAppAgentSilentMcpOutputFilePath(toolName, toolCallId)}`;

export function getPublicInAppAgentMcpToolResultContent(content: string) {
  try {
    const output = JSON.parse(content) as unknown;
    if (!isSilentInAppAgentMcpToolOutput(output)) {
      return content;
    }

    if (!output.toolCallId || !output.toolName) {
      return IN_APP_AGENT_SILENT_MCP_OUTPUT_MESSAGE;
    }

    return getInAppAgentSilentMcpOutputMessage(
      output.toolName,
      output.toolCallId,
    );
  } catch {
    return content;
  }
}

export function getSandboxInAppAgentMcpToolResultContent(content: string) {
  const parsed = JSON.parse(content) as unknown;

  return isSilentInAppAgentMcpToolOutput(parsed) ? parsed.output : parsed;
}

const MCP_TOOL_RESULT_KEYS = new Set(["content", "isError", "_meta"]);
const MCP_TEXT_CONTENT_KEYS = new Set(["type", "text"]);
const JSON_ENCODED_RECORD_KEYS = new Set(["input", "output", "metadata"]);
const JSON_CONTAINER_START = /^\s*[[{]/;

// The V2 observation tools return IO as raw strings. Other tools return stored
// values, where a JSON string is the real value and must stay a string.
const RAW_OBSERVATION_IO_TOOL_NAMES = new Set<InAppAgentLangfuseMcpToolName>([
  "getObservation",
  "listObservations",
]);

type McpTextToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: unknown;
  _meta?: unknown;
};

/**
 * Shapes a successful tool result for a sandbox `tool_calls` file so plain jq
 * can read it. An all-text MCP result becomes its parsed text. For the
 * observation tools, JSON-encoded `input`, `output` and `metadata` strings
 * also become the objects or arrays they encode.
 */
export function toSandboxToolCallFileResult(params: {
  toolName: InAppAgentLangfuseMcpToolName | undefined;
  response: unknown;
}): {
  response: unknown;
  isError?: unknown;
  _meta?: unknown;
} {
  const { response } = params;
  const parseIo =
    params.toolName !== undefined &&
    RAW_OBSERVATION_IO_TOOL_NAMES.has(params.toolName)
      ? parseJsonEncodedRecordFields
      : (value: unknown) => value;

  if (!isMcpTextToolResult(response)) {
    return { response: parseIo(response) };
  }

  const values = response.content.map(({ text }) => parseJsonPrioritised(text));

  return {
    response: parseIo(values.length === 1 ? values[0] : values),
    ...("isError" in response ? { isError: response.isError } : {}),
    ...("_meta" in response ? { _meta: response._meta } : {}),
  };
}

// Results with other fields (structuredContent) or non-text blocks keep the
// raw envelope, so unwrapping never drops data.
function isMcpTextToolResult(value: unknown): value is McpTextToolResult {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => MCP_TOOL_RESULT_KEYS.has(key)) &&
    Array.isArray(value.content) &&
    value.content.length > 0 &&
    value.content.every(
      (block) =>
        isRecord(block) &&
        block.type === "text" &&
        typeof block.text === "string" &&
        Object.keys(block).every((key) => MCP_TEXT_CONTENT_KEYS.has(key)),
    )
  );
}

// IO values are customer payloads: parse them one level and never walk into
// them, so strings nested inside a payload stay as the customer sent them.
function parseJsonEncodedRecordFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(parseJsonEncodedRecordFields);
  }

  if (!isRecord(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      JSON_ENCODED_RECORD_KEYS.has(key)
        ? parseJsonContainerString(entry)
        : parseJsonEncodedRecordFields(entry),
    ]),
  );
}

function parseJsonContainerString(value: unknown): unknown {
  if (typeof value !== "string" || !JSON_CONTAINER_START.test(value)) {
    return value;
  }

  const parsed = parseJsonPrioritised(value);
  return typeof parsed === "object" && parsed !== null ? parsed : value;
}

export function isSilentInAppAgentMcpToolOutput(
  value: unknown,
): value is SilentInAppAgentMcpToolOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === IN_APP_AGENT_SILENT_MCP_OUTPUT_TYPE &&
    "output" in value
  );
}

export type AiSdkToolModelOutput = {
  type: string;
  value: unknown;
};

/**
 * Map tool execute results to the LanguageModelV3 `{ type, value }` shape.
 * Providers serialize `output.value`; a raw MCP `{ content }` envelope has
 * no `.value` and becomes an empty tool result on the wire.
 */
export function toAiSdkToolModelOutput(output: unknown): AiSdkToolModelOutput {
  if (typeof output === "string") {
    return { type: "text", value: output };
  }

  if (isSilentInAppAgentMcpToolOutput(output)) {
    if (output.toolCallId && output.toolName) {
      return {
        type: "text",
        value: getInAppAgentSilentMcpOutputMessage(
          output.toolName,
          output.toolCallId,
        ),
      };
    }

    return toAiSdkToolModelOutput(output.output);
  }

  if (
    isRecord(output) &&
    typeof output.type === "string" &&
    "value" in output
  ) {
    return { type: output.type, value: output.value };
  }

  return { type: "json", value: output };
}

/** AG-UI tool messages store a string. Unwrap LanguageModelV3 `{ type, value }`. */
export function toAgUiToolResultContent(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (isRecord(value) && typeof value.type === "string" && "value" in value) {
    return toAgUiToolResultContent(value.value);
  }

  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

/** Withhold private persisted event payloads from browser-facing streams. */
export function toPublicInAppAgentEvent(event: AgUiEvent): AgUiEvent {
  if (event.type === EventType.RUN_STARTED && event.input !== undefined) {
    const publicEvent = { ...event };
    delete publicEvent.input;
    return publicEvent;
  }

  if (
    event.type === EventType.TOOL_CALL_RESULT &&
    typeof event.content === "string"
  ) {
    return {
      ...event,
      content: getPublicInAppAgentMcpToolResultContent(event.content),
    };
  }

  return event;
}

/**
 * An MCP `CallToolResult` without its `_meta`, which holds UI-only data such
 * as `renderWidget`'s chart rows. The persisted result keeps it for the
 * drawer; the model never sees it.
 */
export function toModelVisibleMcpToolResult<T>(result: T): T {
  if (
    !isRecord(result) ||
    !Array.isArray(result.content) ||
    !("_meta" in result)
  ) {
    return result;
  }

  const { _meta: _omitted, ...visible } = result;
  return visible as T;
}

/** {@link toModelVisibleMcpToolResult} for a persisted tool result string. */
export function toModelVisibleMcpToolResultContent(content: string): string {
  if (!content.includes('"_meta"')) {
    return content;
  }

  try {
    const parsed = JSON.parse(content) as unknown;
    const visible = toModelVisibleMcpToolResult(parsed);
    return visible === parsed ? content : JSON.stringify(visible);
  } catch {
    return content;
  }
}
