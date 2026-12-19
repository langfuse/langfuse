import { deepParseJson } from "@langfuse/shared/src/utils/json";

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
export function getTextEnvelope(output: unknown, maxSize: number): unknown {
  let value = output;
  for (let depth = 0; depth < 25 && typeof value === "string"; depth++) {
    if (value.length > maxSize) return undefined;
    const decoded = deepParseJson(value, { maxSize, maxDepth: 1 });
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
