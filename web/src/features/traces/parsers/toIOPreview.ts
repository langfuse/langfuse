import {
  normalizeSpanIO,
  type FilePart,
  type JsonObject,
  type NormalizedIO,
  type NormalizedMessage,
  type NormalizedMessagePart,
  type ToolResultPart,
  type ToolDefinition as NormalizedToolDefinition,
} from "@langfuse/shared/src/utils/normalized-io";
import {
  computeToolCallBookkeeping,
  type ChatMlMessage,
  type ChatMLParserResult,
} from "../hooks/useChatMLParser";

const MEDIA_REFERENCE_PREFIX = "@@@langfuseMedia:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function toMediaReference(file: FilePart): string | undefined {
  if (file.content.kind !== "reference") return undefined;

  const source = file.providerMetadata?.source;
  const mediaType = file.mediaType;
  if (typeof source !== "string" || !mediaType) return undefined;

  return `${MEDIA_REFERENCE_PREFIX}type=${mediaType}|id=${file.content.id}|source=${source}@@@`;
}

function toImageContentPart(file: FilePart): Record<string, unknown> | string {
  const reference = toMediaReference(file);
  if (reference) {
    return {
      type: "image_url",
      image_url: { url: reference },
    };
  }

  if (file.content.kind === "url") {
    return {
      type: "image_url",
      image_url: { url: file.content.url },
    };
  }

  if (file.content.kind === "reference") {
    return file.content.id;
  }

  const data = file.content.data.startsWith("data:")
    ? file.content.data
    : `data:${file.mediaType ?? "image/*"};base64,${file.content.data}`;
  return {
    type: "image_url",
    image_url: { url: data },
  };
}

function toToolDefinition(definition: NormalizedToolDefinition): {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
  type?: string;
} {
  const parameters = isRecord(definition.inputSchema)
    ? definition.inputSchema
    : undefined;

  return {
    name: definition.name,
    ...(definition.description ? { description: definition.description } : {}),
    ...(parameters ? { parameters } : {}),
    ...(definition.type ? { type: definition.type } : {}),
  };
}

type ToolCallResponse = {
  output: ToolResultPart["output"]["value"];
  isError?: boolean;
  message?: ChatMlMessage;
} | null;

function toToolCallPart(
  part: Extract<NormalizedMessagePart, { type: "tool-call" }>,
) {
  return {
    id: part.toolCallId ?? "",
    name: part.toolName,
    arguments: part.input,
    ...(part.toolType ? { type: part.toolType } : {}),
    // Paired by toIOPreview below; null = no result in this observation.
    response: null as ToolCallResponse,
  };
}

function toToolResultMessage(
  part: Extract<NormalizedMessagePart, { type: "tool-result" }>,
): ChatMlMessage {
  // Deliberately no `name`: the renderer titles messages name-over-role, and
  // a tool result must render as a tool turn, not as a participant named
  // after the tool. The tool name stays on the paired tool-call part.
  const content =
    part.output.type === "content"
      ? toChatMessages({
          role: "tool",
          source: "output",
          parts: part.output.value,
        }).main
      : { content: part.output.value };
  return {
    ...content,
    role: "tool",
    ...(part.toolCallId ? { tool_call_id: part.toolCallId } : {}),
  } as ChatMlMessage;
}

type ProjectedMessage = {
  main: ChatMlMessage | undefined;
  toolCallEntries: ReturnType<typeof toToolCallPart>[];
  toolResultParts: Extract<NormalizedMessagePart, { type: "tool-result" }>[];
};

function toChatMessages(message: NormalizedMessage): ProjectedMessage {
  const contentParts: Array<string | Record<string, unknown>> = [];
  const thinking: Array<{
    type: "thinking";
    content: string;
    signature?: string;
  }> = [];
  const redactedThinking: Array<{ type: "redacted_thinking"; data: string }> =
    [];
  const jsonParts: unknown[] = [];
  const toolCalls: ReturnType<typeof toToolCallPart>[] = [];
  const toolResults: Extract<NormalizedMessagePart, { type: "tool-result" }>[] =
    [];
  // Data next to text or images renders inline; otherwise the renderer would
  // hide it behind the passthrough toggle.
  const inlineData = message.parts.some(
    (part) =>
      part.type === "text" ||
      (part.type === "file" && part.mediaType?.startsWith("image/")),
  );

  for (const part of message.parts) {
    switch (part.type) {
      case "text":
        contentParts.push(part.text);
        break;
      case "reasoning":
        if (part.content.kind === "text") {
          thinking.push({
            type: "thinking",
            content: part.content.text,
            ...(part.content.signature
              ? { signature: part.content.signature }
              : {}),
          });
        } else if (
          part.content.kind === "redacted" ||
          part.content.kind === "encrypted"
        ) {
          redactedThinking.push({
            type: "redacted_thinking",
            data: part.content.data,
          });
        } else {
          jsonParts.push(part.content.value);
        }
        break;
      case "tool-call":
        toolCalls.push(toToolCallPart(part));
        break;
      case "tool-result":
        toolResults.push(part);
        break;
      case "file":
        if (part.mediaType?.startsWith("image/")) {
          contentParts.push(toImageContentPart(part));
        } else {
          // The existing ChatML renderer has no generic file part. Keep the
          // complete normalized value in the passthrough JSON view instead.
          jsonParts.push(part);
        }
        break;
      case "data":
        if (inlineData) {
          contentParts.push({
            type: "text",
            text: "```json\n" + JSON.stringify(part.value, null, 2) + "\n```",
          });
        } else {
          jsonParts.push(part.value);
        }
        break;
      case "custom":
        jsonParts.push({ kind: part.kind, value: part.value });
        break;
    }
  }

  const hasStructuredParts = contentParts.some(
    (part) => typeof part !== "string",
  );
  const content = (() => {
    if (hasStructuredParts) {
      return contentParts.map((part) =>
        typeof part === "string" ? { type: "text", text: part } : part,
      );
    }
    if (contentParts.length > 0) {
      return contentParts.join("");
    }
    return undefined;
  })();

  const json = (() => {
    if (jsonParts.length === 0) {
      return undefined;
    }
    if (jsonParts.length === 1) {
      return jsonParts[0];
    }
    return jsonParts;
  })();

  const hasMainMessage =
    content !== undefined ||
    thinking.length > 0 ||
    redactedThinking.length > 0 ||
    toolCalls.length > 0 ||
    json !== undefined;

  const mainMessage = hasMainMessage
    ? ({
        role: message.role,
        // `senderName` is deliberately not mapped to ChatML `name`: the
        // renderer titles messages name-over-role, and this view titles by
        // role.
        ...(content !== undefined ? { content } : {}),
        ...(thinking.length > 0 ? { thinking } : {}),
        ...(redactedThinking.length > 0
          ? { redacted_thinking: redactedThinking }
          : {}),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        ...(json !== undefined ? { json } : {}),
      } as ChatMlMessage)
    : undefined;

  // Tool results stay parts here: toIOPreview pairs them into their call
  // entries across messages before the leftovers become standalone messages.
  return {
    main: mainMessage,
    toolCallEntries: toolCalls,
    toolResultParts: toolResults,
  };
}

/**
 * A record without a role, such as `{ text, score }`, becomes a text message.
 * Appends its other fields as data, which would otherwise not be shown.
 */
function withFieldsNextToText(
  message: NormalizedMessage,
  io: NormalizedIO,
): NormalizedMessage {
  const raw = io.span[message.source];
  if (!isRecord(raw) || Array.isArray(raw)) return message;
  // Roles and types mark provider messages, whose extra fields are envelope
  // details rather than user data.
  if ("role" in raw || "author" in raw || "type" in raw) return message;

  const textKey = "content" in raw ? "content" : "text";
  const text = raw[textKey];
  if (typeof text !== "string") return message;

  const isOnlyMessage =
    io.messages.filter(({ source }) => source === message.source).length === 1;
  if (!isOnlyMessage) return message;

  // The message can also come from another field, such as `messages`. Then it
  // stays the same when the text field is left out.
  const { [textKey]: _, ...rest } = raw;
  const withoutText = normalizeSpanIO({
    input: message.source === "input" ? rest : undefined,
    output: message.source === "output" ? rest : undefined,
    metadata: undefined,
  });
  const showsText =
    JSON.stringify(withoutText.messages[0]?.parts) !==
    JSON.stringify(message.parts);
  if (!showsText) return message;

  // Tools and tool calls have their own place in the preview.
  const shownKeys = [textKey, "tools", "tool_calls", "toolCalls"];
  const fields = Object.entries(raw).filter(
    ([key]) => !shownKeys.includes(key),
  );
  if (fields.length === 0) return message;

  return {
    ...message,
    parts: [
      ...message.parts,
      { type: "data", value: Object.fromEntries(fields) as JsonObject },
    ],
  };
}

/**
 * Projects normalized I/O into the existing ChatML-shaped preview contract.
 * This is intentionally a web-only compatibility layer; the normalized parser
 * remains independent of React and the current rendering components.
 */
export function toIOPreview(io: NormalizedIO): ChatMLParserResult {
  const projected = io.messages.map((message) => ({
    source: message.source,
    ...toChatMessages(withFieldsNextToText(message, io)),
  }));

  // Pair tool results into their call entries by id (calls and results can
  // live in different messages). First call with an id wins; a result whose
  // id is unknown or already answered stays a standalone tool message, so
  // nothing is ever dropped.
  const callEntryById = new Map<
    string,
    ProjectedMessage["toolCallEntries"][number]
  >();
  for (const { toolCallEntries } of projected) {
    for (const entry of toolCallEntries) {
      if (entry.id && !callEntryById.has(entry.id)) {
        callEntryById.set(entry.id, entry);
      }
    }
  }

  const projectedMessages = projected.map(
    ({ source, main, toolResultParts }) => {
      const standaloneResults = toolResultParts.filter((part) => {
        const entry = part.toolCallId
          ? callEntryById.get(part.toolCallId)
          : undefined;
        if (!entry || entry.response !== null) return true;
        entry.response = {
          output: part.output.value,
          ...(part.output.type === "content"
            ? { message: toToolResultMessage(part) }
            : {}),
          ...(part.isError !== undefined ? { isError: part.isError } : {}),
        };
        return false;
      });
      return {
        source,
        messages: [
          ...(main ? [main] : []),
          ...standaloneResults.map(toToolResultMessage),
        ],
      };
    },
  );
  const allMessages = projectedMessages.flatMap(({ messages }) => messages);
  const inputMessageCount = projectedMessages.reduce(
    (count, { source, messages }) =>
      count + (source === "input" ? messages.length : 0),
    0,
  );
  const bookkeeping = computeToolCallBookkeeping(
    allMessages,
    inputMessageCount,
    io.toolDefinitions.map(toToolDefinition),
  );

  return {
    canDisplayAsChat: allMessages.length > 0,
    allMessages,
    // Input fields the parser did not turn into messages or tool definitions.
    // The parser removes each field as it consumes it, so this is the leftover.
    additionalInput: io.additionalInput,
    inputMessageCount,
    ...bookkeeping,
  };
}
