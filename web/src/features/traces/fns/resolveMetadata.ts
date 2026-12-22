/* eslint-disable @repo/export-rules */
import { EvalExecutionMetadataKey } from "@langfuse/shared";

const readId = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

const parseMetadata = (metadata: unknown): unknown => {
  if (typeof metadata !== "string") return metadata;
  try {
    return JSON.parse(metadata);
  } catch {
    return null;
  }
};

export const resolveEvalExecutionMetadata = (
  metadata: unknown,
): { targetTraceId: string | null; targetSessionId: string | null } => {
  const parsedMetadata = parseMetadata(metadata);
  if (typeof parsedMetadata !== "object" || parsedMetadata === null)
    return { targetTraceId: null, targetSessionId: null };
  const record = parsedMetadata as Record<string, unknown>;
  return {
    targetTraceId: readId(record[EvalExecutionMetadataKey.TARGET_TRACE_ID]),
    targetSessionId: readId(record[EvalExecutionMetadataKey.TARGET_SESSION_ID]),
  };
};
