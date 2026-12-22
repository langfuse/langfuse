export type SessionSpanActivity = {
  sessionId: string;
  spanStartTimeISO: string;
  /** Already filtered and sampled; [] still records activity. */
  ruleIds: readonly string[];
  /** Estimated bytes for dispatch after the writer accepts the post-overflow row. */
  serializedEventBytes: number;
};

type RecordSessionActivity = (
  projectId: string,
  activity: readonly SessionSpanActivity[],
) => Promise<void>;

/** Accepted spans of admitted sessions, flushed once per ingestion batch. */
export const recordSessionActivity: RecordSessionActivity = async () => {};
