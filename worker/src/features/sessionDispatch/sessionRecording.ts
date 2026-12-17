export type SessionSpanActivity = {
  sessionId: string;
  spanStartTimeISO: string;
  /** Already filtered and sampled; [] still records activity. */
  ruleIds: readonly string[];
};

type RecordSessionActivity = (
  projectId: string,
  activity: readonly SessionSpanActivity[],
) => Promise<void>;

/** Accepted spans of admitted sessions, flushed once per ingestion batch. */
export const recordSessionActivity: RecordSessionActivity = async () => {};
