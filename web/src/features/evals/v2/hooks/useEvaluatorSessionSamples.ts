import {
  MATCHING_SESSIONS_MAX_WINDOW_MS,
  type FilterState,
} from "@langfuse/shared";

import { api, shouldRetryQuery, type RouterOutputs } from "@/src/utils/api";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

export type SessionSample =
  RouterOutputs["evalsV2"]["rules"]["listMatchingSessions"][number];

const SESSION_SAMPLE_LIMIT = 10;

/** The user's picked session while it still matches, otherwise the newest match. */
export function selectSessionSample(
  sessions: SessionSample[],
  pickedSessionId: string | null,
): SessionSample | null {
  return (
    sessions.find((session) => session.sessionId === pickedSessionId) ??
    sessions[0] ??
    null
  );
}

/** The last 30 days of the time range. A range without an end ends now. */
export function toSessionSampleWindow(
  timeRange: AbsoluteTimeRange | null,
): AbsoluteTimeRange {
  const to = timeRange?.to ?? new Date();
  const earliest = to.getTime() - MATCHING_SESSIONS_MAX_WINDOW_MS;
  const from =
    timeRange && timeRange.from.getTime() > earliest
      ? timeRange.from
      : new Date(earliest);
  return { from, to };
}

/** The newest sessions matching the filter within the session window. */
export function useEvaluatorSessionSamples({
  projectId,
  sessionWindow,
  filter,
  enabled,
}: {
  projectId: string;
  sessionWindow: AbsoluteTimeRange;
  filter: FilterState;
  enabled?: boolean;
}) {
  return api.evalsV2.rules.listMatchingSessions.useQuery(
    {
      projectId,
      filter,
      fromTimestamp: sessionWindow.from,
      toTimestamp: sessionWindow.to,
      limit: SESSION_SAMPLE_LIMIT,
    },
    {
      enabled,
      // The sample shows every error inline. A 400 is a rejected filter or an exceeded query limit, so retrying can't help.
      meta: { silentAllErrors: true },
      retry: (failureCount, error) =>
        error.data?.httpStatus !== 400 && shouldRetryQuery(failureCount, error),
    },
  );
}
