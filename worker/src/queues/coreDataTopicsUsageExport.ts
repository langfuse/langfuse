import {
  getTopicFacetSummariesHourlyInCreationInterval,
  logger,
  type StorageService,
  type TopicFacetSummaryHourlyUsageRow,
} from "@langfuse/shared/src/server";
import {
  allowlisted,
  INVALID_SENTINEL,
  KNOWN_SUPPORTED_MODELS,
  uploadTableCoreDataJsonl,
} from "./coreDataS3ExportQueue";

// Mirrors coreDataMediaUsageExport: one JSONL object per closed UTC day,
// written once, with hourly counts, tokens, and costs from ClickHouse
// `topic_facet_summaries` grouped by `created_at` UTC hour.
const TOPICS_USAGE_TABLE_NAME = "topicsFacetSummariesHourly";
// Closed UTC days checked on every run: yesterday and the two days before it.
const TOPICS_USAGE_LOOKBACK_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const toUtcDay = (date: Date) =>
  new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );

const addUtcDays = (day: Date, days: number) =>
  new Date(day.getTime() + days * DAY_MS);

// `YYYY/MM/DD` of a UTC day, zero-padded.
const formatUtcDayPath = (day: Date) =>
  day.toISOString().slice(0, 10).replaceAll("-", "/");

// The table name doubles as the S3 object base name, so a day lands at
// `{prefix}topicsFacetSummariesHourly/YYYY/MM/DD.jsonl`.
const topicsUsageDayTableName = (day: Date) =>
  `${TOPICS_USAGE_TABLE_NAME}/${formatUtcDayPath(day)}`;

const topicsUsageDayKey = (uploadPrefix: string, day: Date) =>
  `${uploadPrefix}${topicsUsageDayTableName(day)}.jsonl`;

/** Closed UTC days of the look-back window, oldest first. */
const getTopicsUsageLookbackDays = (now: Date): Date[] => {
  const today = toUtcDay(now);
  return Array.from({ length: TOPICS_USAGE_LOOKBACK_DAYS }, (_, index) =>
    addUtcDays(today, index - TOPICS_USAGE_LOOKBACK_DAYS),
  );
};

const topicsUsageDayExists = async (
  s3Client: StorageService,
  uploadPrefix: string,
  day: Date,
): Promise<boolean> => {
  const key = topicsUsageDayKey(uploadPrefix, day);
  const files = await s3Client.listFiles(key);
  return files.some((file) => file.file === key);
};

const mapTopicsUsageHourlyRow = (row: TopicFacetSummaryHourlyUsageRow) => ({
  projectId: row.projectId,
  hour: row.hour,
  facetId: row.facetId,
  facetVersion: row.facetVersion,
  unitType: row.unitType,
  triggerType: row.triggerType,
  processingState: row.processingState,
  summaryModel: allowlisted(row.summaryModel, KNOWN_SUPPORTED_MODELS),
  embeddingModel: allowlisted(row.embeddingModel, KNOWN_SUPPORTED_MODELS),
  summaryCount: row.summaryCount,
  billableSummaryCount: row.billableSummaryCount,
  uniqueTraceCount: row.uniqueTraceCount,
  uniqueSessionCount: row.uniqueSessionCount,
  transcriptBytesSum: row.transcriptBytesSum,
  inputTokensSum: row.inputTokensSum,
  outputTokensSum: row.outputTokensSum,
  inputCostSum: row.inputCostSum,
  outputCostSum: row.outputCostSum,
  totalCostSum: row.totalCostSum,
});

/**
 * Writes one JSONL object per closed UTC day with hourly Topics facet summary
 * volume, billable summary counts, token totals, and calculated costs per
 * project, facet version, unit type, trigger type, processing state, and
 * allowlisted models.
 *
 * Each run checks yesterday and the two days before it and writes every day
 * whose object does not exist yet, so a day missed by a failed run is filled in
 * by the next one. Existing day objects are never rewritten and no history
 * before the look-back window is exported. No customer-authored text, prompts,
 * summaries, topic labels, environments, trace names, or custom model names are
 * exported.
 */
export const exportTopicsUsageHourly = async ({
  s3Client,
  uploadPrefix,
  now = new Date(),
}: {
  s3Client: StorageService;
  uploadPrefix: string;
  now?: Date;
}): Promise<void> => {
  const supportedModelsList = Array.from(KNOWN_SUPPORTED_MODELS);
  let exportedDays = 0;

  for (const day of getTopicsUsageLookbackDays(now)) {
    if (await topicsUsageDayExists(s3Client, uploadPrefix, day)) {
      continue;
    }

    // `created_at` is outside `topic_facet_summaries`'s sort key, so run one
    // ClickHouse query per missing closed day and slice it into pages for S3.
    let dayRowsPromise: Promise<TopicFacetSummaryHourlyUsageRow[]> | null =
      null;
    let offset = 0;

    await uploadTableCoreDataJsonl({
      s3Client,
      uploadPrefix,
      tableName: topicsUsageDayTableName(day),
      fetchPage: async ({ take }) => {
        if (!dayRowsPromise) {
          dayRowsPromise = getTopicFacetSummariesHourlyInCreationInterval({
            start: day,
            end: addUtcDays(day, 1),
            supportedModels: supportedModelsList,
            invalidModelSentinel: INVALID_SENTINEL,
          });
        }
        const allRows = await dayRowsPromise;
        const page = allRows.slice(offset, offset + take);
        offset += page.length;
        return page;
      },
      mapRow: mapTopicsUsageHourlyRow,
    });
    exportedDays++;
  }

  logger.info(
    `[CORE DATA] Finished ${TOPICS_USAGE_TABLE_NAME} (exported ${exportedDays} of ${TOPICS_USAGE_LOOKBACK_DAYS} look-back days)`,
  );
};
