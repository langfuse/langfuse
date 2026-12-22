/* eslint-disable @repo/export-rules */
import { EvalExecutionMetadataKey } from "@langfuse/shared";

export const resolveEvalExecutionMetadata = (
  parsedMetadata: unknown,
): { targetTraceId: string | null; targetSessionId: string | null } => {
  if (typeof parsedMetadata !== "object" || parsedMetadata === null)
    return { targetTraceId: null, targetSessionId: null };
  const metadata = parsedMetadata as Record<string, unknown>;
  return {
    targetTraceId: readId(metadata[EvalExecutionMetadataKey.TARGET_TRACE_ID]),
    targetSessionId: readId(
      metadata[EvalExecutionMetadataKey.TARGET_SESSION_ID],
    ),
  };
};

const readId = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
