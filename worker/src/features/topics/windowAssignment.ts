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
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  getTopicRule,
  getTopicRuleMapRow,
  getTopicRun,
  getTopicSetupSummaryCounts,
  readTopicRunTraceIds,
  streamTopicWindowSummaries,
  summarizedTopicMatchesQuery,
  writeTopicAssignments,
} from "@langfuse/shared/topics/server";
import { createTopicAssigner } from "./assignments";
import { MAX_CLUSTERING_ROWS } from "./processTopicsExecution";
import { topicRefitsStopping } from "./refitShutdown";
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
 * refit's map, slice by slice from the newest. `saveProgress` stores the slices
 * finished by each write on the job, so a retry resumes after them. Stops once a
 * newer map serves the rule, and returns "interrupted" when the worker shuts down.
 */
export async function processTopicWindowAssignment(
  payload: WindowAssignmentPayload,
  saveProgress: (payload: WindowAssignmentPayload) => Promise<void>,
): Promise<"done" | "interrupted"> {
  const job = await loadWindowJob(payload);
  if (!job) return "done";
  const { projectId, runId, ruleId, window } = job;
  return instrumentAsync(
    { name: "topics-window-assignment", traceScope: "topics" },
    async (span) => {
      span.setAttributes({
        "langfuse.project.id": projectId,
        "langfuse.topics.rule_id": ruleId,
        "langfuse.topics.run_id": runId,
      });
      const sampleBound =
        payload.sampleBound === undefined
          ? await windowSampleBound(job)
          : payload.sampleBound;
      // Read from the primary the refit wrote, so replica lag cannot assign the sample again.
      const sampled = new Set(
        await readTopicRunTraceIds(
          projectId,
          job.facet,
          runId,
          window,
          MAX_CLUSTERING_ROWS,
        ),
      );
      const assign = createTopicAssigner({
        projectId,
        facet: job.facet,
        embeddingConfig: job.embeddingConfig,
        run: job.run,
        ruleId,
        origin: "online",
        createdAt: new Date().toISOString(),
      });
      const startedAt = performance.now();
      let rows = 0;
      let outcome: "done" | "interrupted" = "done";
      // Newest first, so the recent days are placed even if a newer map supersedes this one.
      let to = payload.through ? new Date(payload.through) : window.to;
      let batch: TopicAssignment[] = [];
      // Slices share writes, so a sparse window does not create a small part per slice.
      const flush = async () => {
        await writeTopicAssignments(batch);
        batch = [];
        await saveProgress({
          projectId,
          runId,
          sampleBound,
          through: to.toISOString(),
        });
      };
      try {
        while (to > window.from && (await isServing(job))) {
          const from = new Date(
            Math.max(window.from.getTime(), to.getTime() - SLICE_MS),
          );
          const finished = await readSlice(
            job,
            { from, to },
            sampleBound,
            async (summaries) => {
              const assigned = assign(
                summaries.filter(({ traceId }) => !sampled.has(traceId!)),
              );
              if (batch.length + assigned.length > WRITE_BATCH_ROWS)
                await flush();
              batch.push(...assigned);
              rows += assigned.length;
            },
          );
          if (!finished) {
            outcome = "interrupted";
            break;
          }
          to = from;
        }
      } finally {
        // A slice that fails must not lose the finished ones.
        await flush();
      }
      span.setAttribute("langfuse.topics.window_assignment_rows", rows);
      logger.info("Topics window assignment finished", {
        projectId,
        ruleId,
        runId,
        rows,
        outcome,
        superseded: outcome === "done" && to > window.from,
        durationMs: Math.round(performance.now() - startedAt),
      });
      return outcome;
    },
  );
}

type WindowJob = NonNullable<Awaited<ReturnType<typeof loadWindowJob>>>;

/** The completed rule run and what reading its window needs; null when either is gone. */
async function loadWindowJob(payload: WindowAssignmentPayload) {
  const { projectId, runId } = payload;
  const run = await getTopicRun(projectId, runId);
  if (!run?.ruleId || run.status !== "completed") return null;
  const ruleId = run.ruleId;
  const rule = await getTopicRule(projectId, ruleId);
  if (!rule) return null;
  const facet = { facetId: run.facetId, version: run.facetVersion };
  const embeddingConfig = {
    embeddingModel: String(run.config.embeddingModel),
    embeddingDimensions: Number(run.config.dimensions),
  };
  const read = async (timeRange: TopicTimeRange) => ({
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
  return {
    projectId,
    runId,
    ruleId,
    run,
    facet,
    embeddingConfig,
    window: topicTimeRangeSchema.parse(run.config.timeRange),
    read,
  };
}

/** The unit_hash cut that keeps about the job's row limit; null reads every unit. */
async function windowSampleBound(job: WindowJob): Promise<string | null> {
  // An estimate is enough to place the cut.
  const [{ count }] = await getTopicSetupSummaryCounts(
    job.projectId,
    [job.facet],
    job.embeddingConfig,
    job.window,
    (await job.read(job.window)).traces,
  );
  // k = limit / count * 2^64
  return count > TOPICS_WINDOW_ASSIGNMENT_MAX_TRACES
    ? (
        (BigInt(TOPICS_WINDOW_ASSIGNMENT_MAX_TRACES) * 2n ** 64n) /
        BigInt(count)
      ).toString()
    : null;
}

async function isServing(job: WindowJob) {
  const serving = await getTopicRuleMapRow(
    job.projectId,
    job.ruleId,
    job.facet.facetId,
  );
  return serving?.id === job.runId;
}

/**
 * Streams one slice to `assign`; returns false when the worker shuts down first.
 * A resumed job reads the slice again, and its rows replace the ones written here.
 */
async function readSlice(
  job: WindowJob,
  timeRange: TopicTimeRange,
  sampleBound: string | null,
  assign: (
    summaries: Parameters<ReturnType<typeof createTopicAssigner>>[0],
  ) => Promise<void>,
): Promise<boolean> {
  for await (const summaries of streamTopicWindowSummaries({
    ...(await job.read(timeRange)),
    sampleBound,
  })) {
    if (topicRefitsStopping()) return false;
    for (const part of chunk(summaries, CLASSIFY_ROWS)) {
      await assign(part);
      await yieldToEventLoop();
    }
  }
  return true;
}
