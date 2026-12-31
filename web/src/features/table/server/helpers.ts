import { TraceDeleteBatchActionConfigSchema } from "@langfuse/shared";

// The worker may start a retry as soon as retryAfter passes; keep a margin so
// a replacement never overlaps a pass that has just begun.
const TRACE_DELETE_REPLACE_MARGIN_MS = 30_000;

export const generateBatchActionId = (
  projectId: string,
  actionId: string,
  tableName: string,
) => {
  return `${projectId}-${tableName}-${actionId}`;
};

/**
 * A trace-delete action waiting to retry after failed passes stays active but
 * is not running, so a new delete may replace it.
 */
export const isTraceDeleteBatchActionBackingOff = (
  config: unknown,
  now: Date = new Date(),
) => {
  const parsed = TraceDeleteBatchActionConfigSchema.safeParse(config);
  if (!parsed.success || parsed.data.retryAfter === null) return false;
  return (
    new Date(parsed.data.retryAfter).getTime() >
    now.getTime() + TRACE_DELETE_REPLACE_MARGIN_MS
  );
};
