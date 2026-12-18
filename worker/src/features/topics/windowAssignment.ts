import { chunk } from "lodash";
import { prisma } from "@langfuse/shared/src/db";
import {
  instrumentAsync,
  logger,
  type QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import {
  TOPICS_WINDOW_ASSIGNMENT_MAX_TRACES,
  topicTimeRangeSchema,
  type TopicAssignment,
} from "@langfuse/shared/topics";
import {
  getTopicRule,
  getTopicRuleMapRow,
  getTopicRun,
  getTopicSetupSummaryCounts,
  streamTopicWindowSummaries,
  summarizedTopicMatchesQuery,
  writeTopicAssignments,
} from "@langfuse/shared/topics/server";
import { createTopicAssigner } from "./assignments";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";

type WindowAssignmentPayload =
  TQueueJobTypes[QueueName.TopicsWindowAssignment]["payload"];

// One read and one resume step; each read also checks 2 days either side for newer versions.
const SLICE_MS = 24 * 3_600_000;
const WRITE_BATCH_ROWS = 20_000;
// Rows classified between two yields to the event loop.
const CLASSIFY_ROWS = 64;

/**
 * Assigns the summaries of a refit's window that its fit did not sample to the
 * refit's map, slice by slice from the newest. `saveProgress` stores each
 * finished slice on the job, so a retry resumes after it. Stops once a newer
 * map serves the rule.
 */
export async function processTopicWindowAssignment(
  payload: WindowAssignmentPayload,
  saveProgress: (payload: WindowAssignmentPayload) => Promise<void>,
): Promise<void> {
  const { projectId, runId } = payload;
  const run = await getTopicRun(projectId, runId);
  if (!run?.ruleId || run.status !== "completed") return;
  const ruleId = run.ruleId;
  const rule = await getTopicRule(projectId, ruleId);
  if (!rule) return;
  const facet = { facetId: run.facetId, version: run.facetVersion };
  const embeddingConfig = {
    embeddingModel: String(run.config.embeddingModel),
    embeddingDimensions: Number(run.config.dimensions),
  };
  const window = topicTimeRangeSchema.parse(run.config.timeRange);
  const read = async (timeRange: typeof window) => ({
    projectId,
    facet,
    embeddingConfig,
    timeRange,
    traces:
      rule.filter.length > 0
        ? await summarizedTopicMatchesQuery(
            { projectId, facet, filter: rule.filter, ...timeRange },
            prisma,
          )
        : undefined,
  });
  await instrumentAsync(
    { name: "topics-window-assignment", traceScope: "topics" },
    async (span) => {
      span.setAttributes({
        "langfuse.project.id": projectId,
        "langfuse.topics.rule_id": ruleId,
        "langfuse.topics.run_id": runId,
      });
      let sampleBound = payload.sampleBound;
      if (sampleBound === undefined) {
        // An estimate is enough to place the cut.
        const [{ count }] = await getTopicSetupSummaryCounts(
          projectId,
          [facet],
          embeddingConfig,
          window,
          (await read(window)).traces,
        );
        // k = limit / count * 2^64; without a cut every unit is read.
        sampleBound =
          count > TOPICS_WINDOW_ASSIGNMENT_MAX_TRACES
            ? (
                (BigInt(TOPICS_WINDOW_ASSIGNMENT_MAX_TRACES) * 2n ** 64n) /
                BigInt(count)
              ).toString()
            : null;
      }
      const assign = createTopicAssigner({
        projectId,
        facet,
        embeddingConfig,
        run,
        ruleId,
        origin: "online",
        createdAt: new Date().toISOString(),
      });
      const startedAt = performance.now();
      let rows = 0;
      // Newest first, so the recent days are placed even if a newer map supersedes this one.
      let to = payload.through ? new Date(payload.through) : window.to;
      while (to > window.from) {
        const serving = await getTopicRuleMapRow(
          projectId,
          ruleId,
          facet.facetId,
        );
        if (serving?.id !== runId) break;
        const from = new Date(
          Math.max(window.from.getTime(), to.getTime() - SLICE_MS),
        );
        let batch: TopicAssignment[] = [];
        for await (const summaries of streamTopicWindowSummaries({
          ...(await read({ from, to })),
          sampleBound,
          runId,
        })) {
          for (const part of chunk(summaries, CLASSIFY_ROWS)) {
            batch.push(...assign(part));
            await yieldToEventLoop();
          }
          rows += summaries.length;
          if (batch.length >= WRITE_BATCH_ROWS) {
            await writeTopicAssignments(batch);
            batch = [];
          }
        }
        await writeTopicAssignments(batch);
        to = from;
        await saveProgress({
          projectId,
          runId,
          sampleBound,
          through: from.toISOString(),
        });
      }
      span.setAttribute("langfuse.topics.window_assignment_rows", rows);
      logger.info("Topics window assignment finished", {
        projectId,
        ruleId,
        runId,
        rows,
        superseded: to > window.from,
        durationMs: Math.round(performance.now() - startedAt),
      });
    },
  );
}
