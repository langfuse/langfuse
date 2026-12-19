import { useMemo } from "react";
import { type Prisma, deepParseJson } from "@langfuse/shared";
import { normalizeSpanIO } from "@langfuse/shared/src/utils/normalized-io";
import { reportError } from "@/src/utils/reportError";
import { toIOPreview } from "../parsers/toIOPreview";
import { type ChatMLParserResult } from "./useChatMLParser";
import { isOnlyJsonMessage } from "../fns/chatMessageUtils";

/** The same message-level displayability check used by the pretty preview. */
export function hasRenderableChatMessages(result: ChatMLParserResult): boolean {
  return (
    result.canDisplayAsChat && !result.allMessages.every(isOnlyJsonMessage)
  );
}

function hasTextParts(message: unknown): boolean {
  return (
    typeof message === "object" &&
    message !== null &&
    "parts" in message &&
    Array.isArray(message.parts) &&
    message.parts.some(
      (part: unknown) =>
        typeof part === "object" &&
        part !== null &&
        "type" in part &&
        part.type === "text" &&
        "content" in part &&
        typeof part.content === "string",
    )
  );
}

/** Decode only the wrappers around OTel messages, never their text parts. */
function getTextEnvelope(output: unknown): unknown {
  let value = output;
  for (let depth = 0; depth < 25 && typeof value === "string"; depth++) {
    if (value.length > 300_000) return undefined;
    const decoded = deepParseJson(value, { maxSize: 300_000, maxDepth: 1 });
    if (decoded === value) return undefined;
    value = decoded;
  }

  const messages =
    typeof value === "object" && value !== null && "messages" in value
      ? value.messages
      : value;
  const hasText = Array.isArray(messages)
    ? messages.some(hasTextParts)
    : hasTextParts(messages);
  return hasText ? value : undefined;
}

/**
 * Parses observation I/O into the contract rendered by the Formatted view.
 *
 * A precomputed result wins so surfaces that already parsed (the session
 * feed) are not parsed twice. Parsing is best-effort: a payload the parser
 * cannot handle yields no chat messages and the view falls back to JSON. The
 * parser is not expected to throw; if it does, that is a parser bug worth a
 * Sentry issue, and the view still falls back to JSON.
 */
export function useIOPreviewParser(
  input: Prisma.JsonValue | undefined,
  output: Prisma.JsonValue | undefined,
  metadata: Prisma.JsonValue | undefined,
  preParsedInput?: unknown,
  preParsedOutput?: unknown,
  preParsedMetadata?: unknown,
  preParsedResult?: ChatMLParserResult,
): ChatMLParserResult {
  const parsedInput = (() => {
    if (preParsedResult) {
      return undefined;
    }
    if (preParsedInput !== undefined) {
      return preParsedInput;
    }
    return deepParseJson(input, { maxSize: 300_000, maxDepth: 25 });
  })();
  const parsedMetadata = (() => {
    if (preParsedResult) {
      return undefined;
    }
    if (preParsedMetadata !== undefined) {
      return preParsedMetadata;
    }
    return deepParseJson(metadata, { maxSize: 100_000, maxDepth: 25 });
  })();

  return useMemo<ChatMLParserResult>(() => {
    if (preParsedResult) return preParsedResult;

    // Recursive parsing mutates arrays and objects, so inspect the wire
    // envelope first. A worker result may already have parsed the text.
    const textEnvelope = getTextEnvelope(output);
    const parsedOutput =
      textEnvelope ??
      (preParsedOutput !== undefined
        ? preParsedOutput
        : deepParseJson(output, { maxSize: 300_000, maxDepth: 25 }));

    const span = {
      input: parsedInput,
      output: parsedOutput,
      metadata: parsedMetadata,
    };
    try {
      return toIOPreview(normalizeSpanIO(span));
    } catch (error) {
      reportError(error, { area: "io-preview-parser" });
      return toIOPreview({ messages: [], toolDefinitions: [], span });
    }
  }, [preParsedResult, parsedInput, output, preParsedOutput, parsedMetadata]);
}
