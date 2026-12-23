import { registeredProviders } from "../../../conventions";
import type { JsonValue, NormalizedMessagePart } from "../../../types";
import {
  isRecord,
  omitKeys,
  optionalString,
  parseArray,
  toJsonValue,
  toProviderMetadata,
} from "../../utils/json";
import { reasoningPart } from "./reasoning";

/** Citation carriers are provider vocabulary (`citationKeys`); the first
 * non-empty carrier lifts verbatim into `providerMetadata.citations`. */
export function extractCitations(
  value: Record<string, unknown>,
): JsonValue | undefined {
  for (const provider of registeredProviders) {
    for (const key of provider.citationKeys ?? []) {
      const citations = parseArray(value[key]);
      if (citations && citations.length > 0) return toJsonValue(citations);
    }
  }
  return undefined;
}

/** Universal text block: OpenAI Responses `input_text`/`output_text` share
 * this shape with the generic `text` type; Gemini's typed thought flag is
 * checked the same way regardless of which of the three type strings matched. */
export function normalizeTextPart(
  value: Record<string, unknown>,
): NormalizedMessagePart | NormalizedMessagePart[] {
  const content = value.text ?? value.content;
  const text = optionalString(content) ?? "";
  if (value.thought === true) {
    return reasoningPart(
      text,
      optionalString(value.thoughtSignature ?? value.thought_signature),
    );
  }
  // LiteLLM+OpenAI Instrumentation may store parsed JSON in a text block's payload.
  if (
    content !== undefined &&
    content !== null &&
    typeof content !== "string"
  ) {
    const providerMetadata = toProviderMetadata(
      omitKeys(value, [
        "type",
        "text",
        "content",
        "providerMetadata",
        "providerOptions",
      ]),
    );
    return {
      type: "data",
      value: toJsonValue(content),
      ...(providerMetadata ? { providerMetadata } : {}),
    };
  }
  const citations = extractCitations(value);
  const textPart: NormalizedMessagePart = {
    type: "text",
    text,
    ...(citations ? { providerMetadata: { citations } } : {}),
  };
  // A block can carry a structured payload in `content` next to its `text`;
  // keep it as a data part after the text instead of dropping it.
  if (isNonEmptyStructuredValue(value.content)) {
    return [textPart, { type: "data", value: toJsonValue(value.content) }];
  }
  return textPart;
}

function isNonEmptyStructuredValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return isRecord(value) && Object.keys(value).length > 0;
}
