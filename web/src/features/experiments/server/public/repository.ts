import {
  parseClickhouseUTCDateTimeFormat,
  type QueryExperimentSummariesParams,
  type QueryExperimentItemsParams,
  queryExperimentSummaryRowsForPublicApi,
  queryExperimentItemRowsForPublicApi,
  queryScoreRecordsForExperimentItems,
  queryScoreRecordsForExperiments,
  type ScoreRecordReadType,
} from "@langfuse/shared/src/server";

const DEFAULT_SCORE_LIMIT = 50;

const groupExperimentScores = (scores: ScoreRecordReadType[]) => {
  return Object.groupBy(
    scores.filter(
      (score): score is ScoreRecordReadType & { dataset_run_id: string } =>
        Boolean(score.dataset_run_id),
    ),
    (score) => score.dataset_run_id,
  );
};

const EXPERIMENT_SCORE_TIMESTAMP_WINDOW_MS = 24 * 60 * 60 * 1000; // 1 day

const scoreTimestampBoundsFromRows = <TRow>(
  rows: TRow[],
  getTimestamp: (row: TRow) => string,
) => {
  const newestRow = rows[0];
  const oldestRow = rows.at(-1);

  if (!newestRow || !oldestRow) {
    throw new Error("Cannot derive score timestamp bounds from an empty page");
  }

  const newestRowTimestamp = parseClickhouseUTCDateTimeFormat(
    getTimestamp(newestRow),
  );
  const oldestRowTimestamp = parseClickhouseUTCDateTimeFormat(
    getTimestamp(oldestRow),
  );

  return {
    fromTimestamp: new Date(
      oldestRowTimestamp.getTime() - EXPERIMENT_SCORE_TIMESTAMP_WINDOW_MS,
    ),
    toTimestamp: new Date(
      Math.min(
        Date.now(),
        newestRowTimestamp.getTime() + EXPERIMENT_SCORE_TIMESTAMP_WINDOW_MS,
      ),
    ),
  };
};

export async function queryExperimentSummariesForPublicApi(
  params: QueryExperimentSummariesParams,
) {
  const rows = await queryExperimentSummaryRowsForPublicApi(params);

  if (!params.includeScores || rows.length === 0) return rows;

  const scoreTimestampBounds = scoreTimestampBoundsFromRows(
    rows,
    (row) => row.cursor_time,
  );
  const scoresByExperimentId = groupExperimentScores(
    await queryScoreRecordsForExperiments({
      projectId: params.projectId,
      experimentIds: rows.map((row) => row.experiment_id),
      // scores need to be newer than the oldest row - 1 day
      fromTimestamp: scoreTimestampBounds.fromTimestamp,
      // scores can't be newer than min(now(), newest row + 1 day)
      toTimestamp: scoreTimestampBounds.toTimestamp,
      scoreLimit: params.scoreLimit ?? DEFAULT_SCORE_LIMIT,
    }),
  );

  return rows.map((row) => ({
    ...row,
    scores: scoresByExperimentId[row.experiment_id] ?? [],
  }));
}

export async function queryExperimentItemsForPublicApi(
  params: QueryExperimentItemsParams,
) {
  const rows = await queryExperimentItemRowsForPublicApi(params);

  if (!params.includeScores || rows.length === 0) return rows;

  const scoreTimestampBounds = scoreTimestampBoundsFromRows(
    rows,
    (row) => row.start_time,
  );
  const scoresByTraceId = Object.groupBy(
    await queryScoreRecordsForExperimentItems({
      projectId: params.projectId,
      traceIds: rows.map((row) => row.trace_id),
      observationIds: rows.map((row) => row.id),
      // scores need to be newer than the oldest item
      min: scoreTimestampBounds.fromTimestamp,
      // scores can't be newer than min(now, newest item + 1 day)
      toTimestamp: scoreTimestampBounds.toTimestamp,
      scoreLimit: params.scoreLimit ?? DEFAULT_SCORE_LIMIT,
    }),
    (score) => score.trace_id ?? "",
  );

  return rows.map((row) => ({
    ...row,
    scores: scoresByTraceId[row.trace_id] ?? [],
  }));
}
