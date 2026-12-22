import { createHash } from "node:crypto";
import { LangfuseNotFoundError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  EventsDispatchQueue,
  getTopicSetupTraceBounds,
  getTopicSetupTraceIds,
  logger,
  QueueJobs,
  TOPIC_SETUP_WINDOW_DAYS,
} from "@langfuse/shared/src/server";
import {
  countTopicTraceSummaries,
  enqueueTopicExecution,
  getProjectTopicsPolicy,
  readTopicExecution,
  readTopicSnapshotSummarizing,
  topicMatchingTraceIdsQuery,
  writeTopicExecution,
  writeTopicSnapshotSummarizing,
  type TopicSnapshotSummarizing,
} from "@langfuse/shared/topics/server";
import type { TopicExecution } from "@langfuse/shared/topics";
import { env } from "../../env";
import { traceKey } from "../eventsDispatch/traceEvents";
import { resolveTraceIdleMs } from "../traceDispatch/traceReadiness";
import {
  getTraceExclusionReason,
  selectDispatchBatches,
  toLimit,
  type PendingTrace,
} from "../traceDispatch/dispatchBatchSelection";
import { eventsDispatchConfig } from "../eventsDispatch/config";

const DAY_MS = 86_400_000;
const SETTLED_SHARE = 0.9;
const STALL_MS = 60_000;
const DEADLINE_MS = 8 * 60_000;
// Spreads dispatch so up to 1,000 summaries reach the provider over about three minutes.
const SPREAD_MS_PER_TRACE = 180;
const MAX_SPREAD_MS = 3 * 60_000;
const spreadFor = (traces: number) =>
  Math.min(MAX_SPREAD_MS, traces * SPREAD_MS_PER_TRACE);
const MAX_FAILED_TICKS = 3;

type SnapshotExecution = TopicExecution & {
  input: Extract<TopicExecution["input"], { operation: "update" }>;
};

/** A snapshot still summarizing: one with summarize settings, before its fit. */
function summarizingSnapshot(
  execution: TopicExecution | null,
): execution is SnapshotExecution {
  return (
    !!execution?.input.analysis.summarize &&
    execution.phase === "summarizing" &&
    (execution.status === "queued" || execution.status === "running")
  );
}

/**
 * Advances a snapshot's summarizing by one step: seeds its traces into
 * events-dispatch once, then counts their summaries until enough settled and
 * enqueues the snapshot's fit. Returns whether it is still summarizing.
 */
export async function tickTopicSnapshotSetup(
  projectId: string,
  executionId: string,
  now = new Date(),
): Promise<boolean> {
  const execution = await readTopicExecution(projectId, executionId);
  if (!summarizingSnapshot(execution)) return false;
  // The latest saved state, so a failure after seeding never re-seeds and pays twice.
  let state = await readTopicSnapshotSummarizing(projectId, executionId);
  try {
    if (!state?.traceIds)
      state = await seed(execution, now, state?.pendingTraceIds);
    return await settle(execution, state, now);
  } catch (error) {
    if (error instanceof LangfuseNotFoundError) return false;
    const failedTicks = (state?.failedTicks ?? 0) + 1;
    const message = error instanceof Error ? error.message : String(error);
    logger.warn("Topics snapshot summarizing tick failed", {
      projectId,
      executionId,
      failedTicks,
      error,
    });
    // A failure before seeding leaves a state without trace IDs, so the next tick seeds again.
    if (failedTicks < MAX_FAILED_TICKS) {
      await writeTopicSnapshotSummarizing(projectId, executionId, {
        ...(state ?? unseeded(execution, now)),
        failedTicks,
      });
      return true;
    }
    await writeTopicExecution({
      ...execution,
      status: "failed",
      phase: "failed",
      error: message,
    });
    return false;
  }
}

function unseeded(
  execution: SnapshotExecution,
  now: Date,
): TopicSnapshotSummarizing {
  return {
    startedAt: now.toISOString(),
    from: execution.input.timeRange.from.toISOString(),
    traceIds: null,
    seededCount: 0,
    grewAt: null,
    settled: 0,
    failedTicks: 0,
  };
}

/** Selects the traces to summarize and enqueues them as events-dispatch jobs, spread out. */
async function seed(
  execution: SnapshotExecution,
  now: Date,
  pendingTraceIds?: string[],
): Promise<TopicSnapshotSummarizing> {
  const { projectId, id: executionId } = execution;
  const { analysis, timeRange, facets, embeddingConfig } = execution.input;
  const summarize = analysis!.summarize!;
  // Settings may have tightened while a snapshot was queued or interrupted.
  const { maxSnapshotTraces } = await getProjectTopicsPolicy(projectId);
  const limit = Math.min(summarize.limit, maxSnapshotTraces ?? summarize.limit);
  const days =
    TOPIC_SETUP_WINDOW_DAYS.find(
      (option) =>
        option >=
        Math.round(
          (timeRange.to.getTime() - timeRange.from.getTime()) / DAY_MS,
        ),
    ) ?? TOPIC_SETUP_WINDOW_DAYS[0];
  const matching =
    !pendingTraceIds && analysis!.filter.length > 0
      ? await topicMatchingTraceIdsQuery(
          { projectId, filter: analysis!.filter, ...timeRange },
          prisma,
        )
      : undefined;
  // Twice the idle wait, so a trace's live processing has most likely finished too.
  let traceIds =
    pendingTraceIds ??
    (matching === null
      ? []
      : await getTopicSetupTraceIds({
          projectId,
          idleMs: 2 * (await resolveTraceIdleMs(projectId)),
          now: timeRange.to,
          days,
          limit,
          seed: executionId,
          order: summarize.selection,
          matching,
          summarized: { facets, embeddingConfig },
        }));
  if (maxSnapshotTraces !== null && !pendingTraceIds) {
    const reservation = await writeTopicSnapshotSummarizing(
      projectId,
      executionId,
      {
        ...unseeded(execution, now),
        pendingTraceIds: traceIds,
      },
    );
    if (reservation.traceIds) return reservation;
    traceIds = reservation.pendingTraceIds!;
  }
  const bounds = await getTopicSetupTraceBounds({
    projectId,
    traceIds: traceIds.slice(0, limit),
    from: timeRange.from,
  });
  const dispatched = await dispatch(projectId, executionId, bounds, now);
  const state: TopicSnapshotSummarizing = {
    startedAt: now.toISOString(),
    from: new Date(
      Math.min(
        timeRange.from.getTime(),
        ...bounds.map(({ minStart }) => minStart),
      ),
    ).toISOString(),
    traceIds: dispatched,
    seededCount: dispatched.length,
    grewAt: null,
    settled: 0,
    failedTicks: 0,
  };
  await writeTopicSnapshotSummarizing(projectId, executionId, state);
  logger.info("Started Topics snapshot summarizing", {
    projectId,
    executionId,
    days,
    selection: summarize.selection,
    seeded: state.seededCount,
  });
  return state;
}

/**
 * Locality batches as the dispatcher forms them, each job carrying the
 * snapshot's ID instead of rule IDs, delayed so they start over the spread.
 */
async function dispatch(
  projectId: string,
  executionId: string,
  bounds: Awaited<ReturnType<typeof getTopicSetupTraceBounds>>,
  now: Date,
) {
  if (bounds.length === 0) return [];
  const queue = EventsDispatchQueue.getInstance();
  if (!queue) throw new Error("Events dispatch queue is unavailable.");
  const all: PendingTrace[] = bounds.map((bound) => ({
    member: traceKey(projectId, bound.traceId),
    due: now.getTime(),
    estimates: { serializedEventBytes: bound.serializedEventBytes },
    trace: {
      projectId,
      traceId: bound.traceId,
      minStart: bound.minStart,
      maxStart: bound.maxStart,
      // Stable per snapshot and trace, so a repeated dispatch hits the Topics dedup instead of paying twice.
      revision: createHash("sha256")
        .update(JSON.stringify([executionId, bound.traceId]))
        .digest("hex")
        .slice(0, 32),
      serializedEventBytes: bound.serializedEventBytes,
    },
  }));
  // The dispatcher's per-trace limits: too heavy or too old to read safely.
  const traceLimits = {
    maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxTraceBytes),
  };
  const candidates = all.filter(
    (entry) => !getTraceExclusionReason(entry, traceLimits),
  );
  if (candidates.length < all.length)
    logger.warn("Topics snapshot excluded traces from summarizing", {
      projectId,
      executionId,
      excluded: all.length - candidates.length,
    });
  const batches = selectDispatchBatches(
    candidates,
    env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE,
    { maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxBatchBytes) },
  );
  const spreadMs = spreadFor(candidates.length);
  for (const [index, batch] of batches.entries()) {
    const traces = batch.map(({ trace }) => trace);
    const id = createHash("sha256")
      .update(JSON.stringify([executionId, traces]))
      .digest("hex");
    await queue.add(
      QueueJobs.EventsDispatchJob,
      {
        id,
        timestamp: now,
        name: QueueJobs.EventsDispatchJob,
        payload: { traces, batchActionId: executionId },
      },
      {
        jobId: id,
        delay: Math.round((index * spreadMs) / batches.length),
      },
    );
  }
  return candidates.map(({ trace }) => trace.traceId);
}

/** Counts the seeded traces' summaries; enqueues the fit once enough settled, the count stalled, or the deadline passed. */
async function settle(
  execution: SnapshotExecution,
  state: TopicSnapshotSummarizing,
  now: Date,
): Promise<boolean> {
  const { projectId, id: executionId } = execution;
  const traceIds = state.traceIds ?? [];
  const counts = await countTopicTraceSummaries(
    projectId,
    execution.input.facets,
    execution.input.embeddingConfig,
    traceIds,
    new Date(state.startedAt),
    new Date(state.from),
  );
  const settled = Math.min(...counts.map((count) => count.settled));
  const grewAt = settled > state.settled ? now.toISOString() : state.grewAt;
  const facets = execution.facets.map((facet) => ({
    ...facet,
    counts: {
      ...facet.counts,
      requested: traceIds.length,
      complete:
        counts.find(({ facetId }) => facetId === facet.facetId)?.settled ?? 0,
    },
  }));
  const done =
    settled >= SETTLED_SHARE * traceIds.length ||
    // A stall counts only once every delayed batch was due.
    (grewAt !== null &&
      now.getTime() - Date.parse(state.startedAt) >=
        spreadFor(state.seededCount) &&
      now.getTime() - Date.parse(grewAt) >= STALL_MS) ||
    now.getTime() - Date.parse(state.startedAt) >= DEADLINE_MS;
  await writeTopicSnapshotSummarizing(projectId, executionId, {
    ...state,
    grewAt,
    settled,
    failedTicks: 0,
  });
  await writeTopicExecution({
    ...execution,
    facets,
    status: done ? "queued" : "running",
    phase: done ? "queued" : "summarizing",
    error: null,
  });
  if (!done) return true;
  try {
    await enqueueTopicExecution(projectId, executionId);
  } catch (error) {
    // Back to summarizing, so the next tick retries the handoff.
    await writeTopicExecution({
      ...execution,
      facets,
      status: "running",
      phase: "summarizing",
      error: null,
    });
    throw error;
  }
  // Nothing reads the trace IDs after the handoff; cost uses metadata.executionId.
  await writeTopicSnapshotSummarizing(projectId, executionId, {
    ...state,
    traceIds: [],
    grewAt,
    settled,
    failedTicks: 0,
  });
  logger.info("Finished Topics snapshot summarizing", {
    projectId,
    executionId,
    seeded: state.seededCount,
    settled,
    durationMs: now.getTime() - Date.parse(state.startedAt),
  });
  return false;
}
