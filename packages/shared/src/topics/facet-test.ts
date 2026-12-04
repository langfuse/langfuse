/** Traces a draft facet test summarizes at most. */
export const TOPICS_FACET_TEST_MAX_TRACES = 10;

export type TopicFacetTestResult = {
  traceId: string;
  /** ISO timestamp of the trace. */
  timestamp: string;
  status: "done" | "skipped" | "failed";
  /** Empty unless the outcome is applicable. */
  summary: string;
  label: string | null;
  outcome: "applicable" | "not_applicable" | "insufficient_input" | null;
  /** Why the trace was skipped or failed, shown to the user. */
  reason: string | null;
};

/** A throwaway run of an unsaved facet on a few traces; lives only in Redis. */
export type TopicFacetTest = {
  id: string;
  runId: string;
  status: "running" | "done" | "failed";
  /** Epoch milliseconds. */
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
  /** Traces selected; 0 until the selection resolves. */
  total: number;
  /** Appended as each trace finishes. */
  results: TopicFacetTestResult[];
};
