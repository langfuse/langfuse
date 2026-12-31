import { useEffect, useMemo, useState } from "react";
import { WORKER_PARSE_LIMITS } from "@/src/workers/json-parser.protocol";
import { parsePreviewEnvelope } from "@/src/workers/jsonParserWorkerClient";
import { getTextEnvelope } from "@/src/workers/textEnvelope";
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

const MAX_INLINE_OUTPUT = 300_000;

function useLargeTextEnvelope(
  output: string | undefined,
  hasPreparedOutput: boolean,
) {
  const [preview, setPreview] = useState<{
    wire: string;
    hasPreparedOutput: boolean;
    value: unknown;
  }>();

  useEffect(() => {
    if (!output) return;
    let active = true;
    parsePreviewEnvelope(output, hasPreparedOutput ? "envelope" : "full")
      .then((value) => {
        if (active) setPreview({ wire: output, hasPreparedOutput, value });
      })
      .catch((error) => {
        if (active) reportError(error, { area: "io-preview-parser" });
      });
    return () => {
      active = false;
    };
  }, [output, hasPreparedOutput]);

  return preview &&
    preview.wire === output &&
    preview.hasPreparedOutput === hasPreparedOutput
    ? preview.value
    : undefined;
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

  const largeOutput =
    typeof output === "string" && output.length > MAX_INLINE_OUTPUT
      ? output
      : undefined;
  const exceedsPreviewLimit =
    largeOutput !== undefined &&
    largeOutput.length > WORKER_PARSE_LIMITS.maxSize;
  const largeEnvelope = useLargeTextEnvelope(
    preParsedResult || exceedsPreviewLimit ? undefined : largeOutput,
    preParsedOutput !== undefined,
  );

  return useMemo<ChatMLParserResult>(() => {
    if (preParsedResult) return preParsedResult;
    // normalizeSpanIO parses raw strings too. Fall back to the raw view before
    // that can put an over-budget parse back on the rendering thread.
    if (exceedsPreviewLimit) {
      return toIOPreview({
        messages: [],
        toolDefinitions: [],
        span: { input: parsedInput, output, metadata: parsedMetadata },
      });
    }

    // Recursive parsing mutates arrays and objects, so inspect the wire
    // envelope first. A worker result may already have parsed the text.
    const textEnvelope = largeOutput
      ? largeEnvelope
      : getTextEnvelope(output, MAX_INLINE_OUTPUT);
    const parsedOutput =
      textEnvelope ??
      (preParsedOutput !== undefined || largeOutput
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
  }, [
    preParsedResult,
    parsedInput,
    output,
    preParsedOutput,
    parsedMetadata,
    largeOutput,
    exceedsPreviewLimit,
    largeEnvelope,
  ]);
}
