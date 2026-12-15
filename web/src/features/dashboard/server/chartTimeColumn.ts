/** The column a `dashboard.chart` query bounds its time range on: scores on their timestamp, observations on their start. */
export const chartTimeColumn = (queryName: string | null | undefined) =>
  queryName === "score-aggregate" ? "scoreTimestamp" : "startTime";
