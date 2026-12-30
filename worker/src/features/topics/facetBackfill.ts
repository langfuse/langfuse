import { createHash } from "node:crypto";
import { prisma } from "@langfuse/shared/src/db";
import {
  EventsDispatchQueue,
  getTopicSetupTraceBounds,
  getTopicSetupTraceIds,
  logger,
  QueueJobs,
  OBSERVATIONS_TO_TRACE_INTERVAL_DAYS,
} from "@langfuse/shared/src/server";
import {
  countTopicTraceSummaries,
  enqueueTopicRuleRefit,
  isTopicFacetBackfillActive,
  listTopicRules,
  readTopicFacetBackfill,
  readTopicFacetBackfillTraces,
  topicMatchingTraceIdsQuery,
  updateTopicFacetBackfill,
  writeTopicFacetBackfillTraces,
  type TopicFacetBackfillRecord,
  TOPIC_FACET_BACKFILL_MAX_FITTING_MS,
} from "@langfuse/shared/topics/server";
import { env } from "../../env";
import { traceKey } from "../eventsDispatch/trace/events";
import { eventsDispatchConfig } from "../eventsDispatch/config";
import { resolveTraceIdleMs } from "../eventsDispatch/trace/recording";
import {
  getTraceExclusionReason,
  selectDispatchBatches,
  toLimit,
  type PendingTrace,
} from "../eventsDispatch/trace/batchSelection";
import { startRuleRefit } from "./nightlyRefit";

export const TOPIC_FACET_BACKFILL_TICK_MS = 30_000;
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 14;
const SETTLED_SHARE = 0.9;
// Spreads the re-summarize so the project's provider sees a steady trickle.
const SPREAD_MS = 60 * 60_000;
// Fails visibly if the refits never finish.
// Past the 15 s per-pod facet cache, so no trace is summarized with the old version.
const DISPATCH_DELAY_MS = 20_000;
const SUMMARY_MARGIN_MS = 2 * 60_000;
const MAX_FAILED_TICKS = 3;

const isFinished = (status: string | undefined) =>
  status === undefined ||
  status === "completed" ||
  status === "failed" ||
  status === "skipped";

/** Advances a project's facet backfill by one step; returns whether it is still active. */
export async function tickTopicFacetBackfill(
  projectId: string,
  backfillId: string,
  now = new Date(),
): Promise<boolean> {
  const record = await readTopicFacetBackfill(projectId);
  if (!record || record.id !== backfillId) return false;
  if (!isTopicFacetBackfillActive(record)) return false;
  try {
    // A previous tick's error is cleared before this tick runs; a fit failure set below stays.
    if (record.failedTicks > 0) record.error = null;
    if (record.status === "selecting") await select(record, now);
    if (record.status === "summarizing") await settle(record, now);
    else if (record.status === "fitting") await followFits(record, now);
    record.failedTicks = 0;
  } catch (error) {
    record.failedTicks += 1;
    record.error = error instanceof Error ? error.message : String(error);
    if (record.failedTicks >= MAX_FAILED_TICKS) record.status = "failed";
    logger.warn("Topics facet backfill tick failed", {
      projectId,
      backfillId,
      failedTicks: record.failedTicks,
      error,
    });
  }
  // A record released or claimed again during this tick is not overwritten.
  if (!(await updateTopicFacetBackfill(record))) return false;
  if (!isTopicFacetBackfillActive(record))
    logger.info("Finished Topics facet backfill", {
      projectId,
      backfillId,
      status: record.status,
      total: record.total,
      done: record.done,
      durationMs: now.getTime() - record.startedAt,
    });
  return isTopicFacetBackfillActive(record);
}

/** Picks each rule's newest traces without a new-version summary and dispatches them, merged and spread. */
async function select(record: TopicFacetBackfillRecord, now: Date) {
  const { projectId } = record;
  const from = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const idleMs = await resolveTraceIdleMs(projectId);
  const rules = (await listTopicRules(projectId, { activeOnly: true })).filter(
    (rule) => record.ruleIds.includes(rule.id),
  );
  const selected = new Map<string, string[]>();
  for (const rule of rules) {
    const facets = record.facets.filter(({ facetId }) =>
      rule.facetIds.includes(facetId),
    );
    if (facets.length === 0) continue;
    const matching =
      rule.filter.length > 0
        ? await topicMatchingTraceIdsQuery(
            { projectId, filter: rule.filter, from, to: now },
            prisma,
          )
        : undefined;
    if (matching === null) continue;
    const traceIds = await getTopicSetupTraceIds({
      projectId,
      idleMs,
      now,
      days: WINDOW_DAYS,
      limit: record.perRuleLimit,
      seed: record.id,
      order: "latest",
      matching,
      summarized: { facets, embeddingConfig: record.embeddingConfig },
    });
    for (const traceId of traceIds)
      selected.set(traceId, [...(selected.get(traceId) ?? []), rule.id]);
  }
  const bounds = await getTopicSetupTraceBounds({
    projectId,
    traceIds: [...selected.keys()],
    from,
  });
  const dispatched = await dispatch(record, bounds, selected, now);
  await writeTopicFacetBackfillTraces(record, dispatched);
  record.total = dispatched.length;
  // The last batch is due at the end of the spread; summarizing takes a little longer.
  record.expectedEndAt =
    now.getTime() + DISPATCH_DELAY_MS + SPREAD_MS + SUMMARY_MARGIN_MS;
  record.refitRuleIds = rules
    .filter((rule) =>
      dispatched.some((traceId) => selected.get(traceId)?.includes(rule.id)),
    )
    .map(({ id }) => id);
  record.expected = Object.fromEntries(
    record.facets.map(({ facetId }) => [
      facetId,
      dispatched.filter((traceId) =>
        rules.some(
          (rule) =>
            rule.facetIds.includes(facetId) &&
            selected.get(traceId)?.includes(rule.id),
        ),
      ).length,
    ]),
  );
  // Newest traces start well inside the window, so progress reads only from their earliest start,
  // less the gap a trace timestamp may have to its first observation.
  record.from = new Date(
    bounds.length > 0
      ? Math.min(...bounds.map(({ minStart }) => minStart)) -
          OBSERVATIONS_TO_TRACE_INTERVAL_DAYS * DAY_MS
      : from.getTime(),
  ).toISOString();
  record.status = dispatched.length > 0 ? "summarizing" : "done";
  logger.info("Started Topics facet backfill", {
    projectId,
    backfillId: record.id,
    rules: rules.length,
    dispatched: dispatched.length,
  });
}

/** Events-dispatch batches carrying each trace's rule IDs, delayed evenly over the spread. */
async function dispatch(
  record: TopicFacetBackfillRecord,
  bounds: Awaited<ReturnType<typeof getTopicSetupTraceBounds>>,
  selected: Map<string, string[]>,
  now: Date,
) {
  if (bounds.length === 0) return [];
  const queue = EventsDispatchQueue.getInstance();
  if (!queue) throw new Error("Events dispatch queue is unavailable.");
  const { projectId } = record;
  const all: PendingTrace[] = bounds.map((bound) => ({
    member: traceKey(projectId, bound.traceId),
    due: now.getTime(),
    estimates: { serializedEventBytes: bound.serializedEventBytes },
    trace: {
      projectId,
      traceId: bound.traceId,
      minStart: bound.minStart,
      maxStart: bound.maxStart,
      // Stable per backfill and trace, so a repeated dispatch hits the Topics dedup instead of paying twice.
      revision: createHash("sha256")
        .update(JSON.stringify([record.id, bound.traceId]))
        .digest("hex")
        .slice(0, 32),
      ruleIds: selected.get(bound.traceId) ?? [],
      serializedEventBytes: bound.serializedEventBytes,
    },
  }));
  const candidates = all.filter(
    (entry) =>
      !getTraceExclusionReason(entry, {
        maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxTraceBytes),
      }),
  );
  const batches = selectDispatchBatches(
    candidates,
    env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE,
    { maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxBatchBytes) },
  );
  for (const [index, batch] of batches.entries()) {
    const traces = batch.map(({ trace }) => trace);
    const id = createHash("sha256")
      .update(JSON.stringify([record.id, traces]))
      .digest("hex");
    await queue.add(
      QueueJobs.EventsDispatchJob,
      {
        id,
        timestamp: now,
        name: QueueJobs.EventsDispatchJob,
        payload: { traces },
      },
      {
        jobId: id,
        delay:
          DISPATCH_DELAY_MS + Math.round((index * SPREAD_MS) / batches.length),
      },
    );
  }
  return candidates.map(({ trace }) => trace.traceId);
}

/** Counts results at the new versions; refits the affected maps at 90% or the deadline. */
async function settle(record: TopicFacetBackfillRecord, now: Date) {
  const { projectId } = record;
  const counts = await countTopicTraceSummaries(
    projectId,
    record.facets,
    record.embeddingConfig,
    await readTopicFacetBackfillTraces(projectId),
    new Date(record.startedAt),
    new Date(record.from ?? record.startedAt),
  );
  // Each facet against the traces of rules using it; the slowest facet sets progress.
  const shares = counts.flatMap(({ facetId, settled }) => {
    const expected = record.expected[facetId] ?? 0;
    return expected > 0 ? [Math.min(1, settled / expected)] : [];
  });
  record.done = Math.floor(record.total * Math.min(1, ...shares));
  if (
    record.done < SETTLED_SHARE * record.total &&
    now.getTime() < record.deadlineAt
  )
    return;
  // A map that got no traces keeps its current topics.
  const rules = (await listTopicRules(projectId, { activeOnly: true })).filter(
    (rule) => record.refitRuleIds.includes(rule.id),
  );
  for (const rule of rules)
    for (const facet of record.facets) {
      if (!rule.facetIds.includes(facet.facetId)) continue;
      const runId = createHash("sha256")
        .update(JSON.stringify(["facet-backfill", record.id, rule.id, facet]))
        .digest("hex")
        .slice(0, 48);
      const existing = await prisma.topicClusteringRun.findFirst({
        where: { projectId, id: runId },
        select: { status: true },
      });
      if (!existing)
        await startRuleRefit({
          runId,
          projectId,
          ruleId: rule.id,
          facet,
          embeddingConfig: record.embeddingConfig,
          now,
          provisional: record.done < record.total,
          smallSample: true,
        });
      else if (existing.status === "pending")
        await enqueueTopicRuleRefit(projectId, runId);
      if (!record.runIds.includes(runId)) record.runIds.push(runId);
    }
  record.status = "fitting";
}

/** Done once every refit finished; a deleted run counts as finished. */
async function followFits(record: TopicFacetBackfillRecord, now: Date) {
  const runs = await prisma.topicClusteringRun.findMany({
    where: { projectId: record.projectId, id: { in: record.runIds } },
    select: { id: true, status: true, error: true },
  });
  const statuses = record.runIds.map(
    (id) => runs.find((run) => run.id === id)?.status,
  );
  if (statuses.every(isFinished)) {
    // A pause records a skipped fit with an error. Too little data does not.
    const failed = runs.filter(
      (run) =>
        run.status === "failed" || (run.status === "skipped" && run.error),
    );
    const anyCompleted = runs.some((run) => run.status === "completed");
    record.status = failed.length > 0 && !anyCompleted ? "failed" : "done";
    if (record.status === "failed")
      record.error = failed[0]?.error ?? "The new maps could not be built.";
    else if (failed.length > 0)
      record.error = `${failed.length} of ${runs.length} maps could not be rebuilt.`;
  } else if (
    now.getTime() >
    record.deadlineAt + TOPIC_FACET_BACKFILL_MAX_FITTING_MS
  ) {
    record.status = "failed";
    record.error = "The new maps did not finish in time.";
  }
}
