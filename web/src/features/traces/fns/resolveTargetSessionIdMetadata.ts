import { EvalExecutionMetadataKey } from "@langfuse/shared";

export function resolveTargetSessionIdMetadata(
  metadata: unknown,
): string | null {
  let parsedMetadata = metadata;

  if (typeof parsedMetadata === "string") {
    try {
      parsedMetadata = JSON.parse(parsedMetadata);
    } catch {
      return null;
    }
  }

  if (typeof parsedMetadata !== "object" || parsedMetadata === null)
    return null;

  const targetSessionId = (parsedMetadata as Record<string, unknown>)[
    EvalExecutionMetadataKey.TARGET_SESSION_ID
  ];
  return typeof targetSessionId === "string" && targetSessionId.length > 0
    ? targetSessionId
    : null;
}
