import { prisma } from "@langfuse/shared/src/db";
import { logger, type StorageService } from "@langfuse/shared/src/server";
import {
  getTopicFacetSummariesHourlyForProject,
  type TopicFacetSummaryHourlyUsageRow,
} from "@langfuse/shared/topics/server";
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
const TOPICS_USAGE_PROJECT_BATCH_SIZE = 100;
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

// Walks Topics-configured projects in `projectId` order, querying one project's
// day slice at a time via the query AST (using the leading `project_id` key) so
// worker memory stays bounded by one page plus at most one project's day rows.
const createTopicsUsageDayPageFetcher = ({
  day,
  supportedModels,
  projectBatchSize,
}: {
  day: Date;
  supportedModels: string[];
  projectBatchSize: number;
}) => {
  const from = day;
  const to = addUtcDays(day, 1);
  let lastProjectId: string | undefined;
  let pendingProjectIds: string[] = [];
  let bufferedRows: TopicFacetSummaryHourlyUsageRow[] = [];
  let projectsExhausted = false;

  return async ({
    take,
  }: {
    take: number;
  }): Promise<TopicFacetSummaryHourlyUsageRow[]> => {
    const page: TopicFacetSummaryHourlyUsageRow[] = [];

    if (bufferedRows.length > 0) {
      page.push(...bufferedRows.splice(0, take));
    }

    while (page.length < take) {
      if (pendingProjectIds.length === 0) {
        if (projectsExhausted) {
          break;
        }
        const configs: Array<{ projectId: string }> =
          await prisma.topicConfig.findMany({
            where: {
              createdAt: { lt: to },
              ...(lastProjectId ? { projectId: { gt: lastProjectId } } : {}),
            },
            orderBy: { projectId: "asc" },
            select: { projectId: true },
            take: projectBatchSize,
          });
        if (configs.length === 0) {
          projectsExhausted = true;
          break;
        }
        lastProjectId = configs[configs.length - 1].projectId;
        pendingProjectIds = configs.map((config) => config.projectId);
        if (configs.length < projectBatchSize) {
          projectsExhausted = true;
        }
      }

      const projectId = pendingProjectIds.shift()!;
      const projectRows = await getTopicFacetSummariesHourlyForProject({
        projectId,
        start: from,
        end: to,
        supportedModels,
        invalidModelSentinel: INVALID_SENTINEL,
      });
      if (projectRows.length === 0) {
        continue;
      }

      const remaining = take - page.length;
      if (projectRows.length <= remaining) {
        page.push(...projectRows);
      } else {
        page.push(...projectRows.slice(0, remaining));
        bufferedRows = projectRows.slice(remaining);
      }
    }

    return page;
  };
};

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
  projectBatchSize = TOPICS_USAGE_PROJECT_BATCH_SIZE,
}: {
  s3Client: StorageService;
  uploadPrefix: string;
  now?: Date;
  projectBatchSize?: number;
}): Promise<void> => {
  const supportedModels = Array.from(KNOWN_SUPPORTED_MODELS);
  let exportedDays = 0;

  for (const day of getTopicsUsageLookbackDays(now)) {
    if (await topicsUsageDayExists(s3Client, uploadPrefix, day)) {
      continue;
    }

    const fetchPage = createTopicsUsageDayPageFetcher({
      day,
      supportedModels,
      projectBatchSize,
    });

    await uploadTableCoreDataJsonl({
      s3Client,
      uploadPrefix,
      tableName: topicsUsageDayTableName(day),
      fetchPage: ({ take }) => fetchPage({ take }),
      mapRow: mapTopicsUsageHourlyRow,
    });
    exportedDays++;
  }

  logger.info(
    `[CORE DATA] Finished ${TOPICS_USAGE_TABLE_NAME} (exported ${exportedDays} of ${TOPICS_USAGE_LOOKBACK_DAYS} look-back days)`,
  );
};
