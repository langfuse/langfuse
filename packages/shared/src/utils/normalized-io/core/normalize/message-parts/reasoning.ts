import type { NormalizedMessagePart, ReasoningPart } from "../../../types";
import { compact, optionalString, toJsonValue } from "../../utils/json";

/** String payloads become visible reasoning text; everything else is data. */
export function reasoningPart(
  payload: unknown,
  signature?: string,
): ReasoningPart {
  return {
    type: "reasoning",
    content:
      typeof payload === "string"
        ? compact({ kind: "text" as const, text: payload, signature })
        : { kind: "data", value: toJsonValue(payload) },
  };
}

/** Universal reasoning-text block: `reasoning`/`reasoning_text`/`summary_text`
 * all carry their payload under one of text/content/thinking/summary, or
 * under `reasoning` in LangChain v1 standard blocks. */
export function normalizeReasoningTextPart(
  value: Record<string, unknown>,
): NormalizedMessagePart | NormalizedMessagePart[] {
  const reasoning =
    value.text ??
    value.content ??
    value.thinking ??
    value.summary ??
    value.reasoning;
  const part = reasoningPart(reasoning, optionalString(value.signature));

  // part.ts counts `signature` and `encrypted_content` as consumed reasoning
  // keys, so a block no dialect claims loses both unless this path emits them.
  const encryptedContent = optionalString(value.encrypted_content);
  return encryptedContent
    ? [
        part,
        {
          type: "reasoning",
          content: { kind: "encrypted", data: encryptedContent },
        },
      ]
    : part;
}
