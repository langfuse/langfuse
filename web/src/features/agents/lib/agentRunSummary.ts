type NativeCounts = { totalCount: number; uniqueTraceCount: number };

export type AgentRunSummary = {
  total: number;
  recordedStarts: number;
  inferredRuns: number;
  approximate: true;
};

/** Native distinct-trace counts are estimates; this is a whole-period summary. */
export function summarizeAgentRuns(
  named: NativeCounts,
  recorded: NativeCounts,
): AgentRunSummary {
  const inferredRuns = Math.max(
    0,
    named.uniqueTraceCount - recorded.uniqueTraceCount,
  );
  return {
    total: recorded.totalCount + inferredRuns,
    recordedStarts: recorded.totalCount,
    inferredRuns,
    approximate: true,
  };
}
