import type { SessionEventsMetricsRow } from "../repositories/events-selects";

/**
 * ClickHouse returns the UInt64 counts as strings.
 */
export const normalizeSessionCounts = <T extends object>(row: T): T => {
  const counts = row as Partial<
    Pick<SessionEventsMetricsRow, "trace_count" | "total_observations">
  >;
  return {
    ...row,
    ...(counts.trace_count !== undefined && {
      trace_count: Number(counts.trace_count),
    }),
    ...(counts.total_observations !== undefined && {
      total_observations: Number(counts.total_observations),
    }),
  };
};
