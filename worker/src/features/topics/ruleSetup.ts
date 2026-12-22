import { createHash } from "node:crypto";
import { LangfuseNotFoundError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  getTopicSetupTraceBounds,
  getTopicSetupTraceIds,
  logger,
  recordDistribution,
  recordIncrement,
  TOPIC_SETUP_WINDOW_DAYS,
} from "@langfuse/shared/src/server";
import {
  clearTopicRuleSetup,
  countTopicTraceSummaries,
  createTopicRun,
  enqueueTopicRuleRefit,
  getEnabledTopicsModels,
  getTopicRule,
  getTopicRuleForProcessing,
  getTopicRun,
  getTopicSetupSummaryCounts,
  isTopicRuleSetupActive,
  listTopicFacets,
  readTopicRuleSetup,
  readTopicRuleSetupTraces,
  topicMatchingTraceIdsQuery,
  writeTopicRuleSetup,
  writeTopicRuleSetupTraces,
  type TopicRuleSetup,
  type TopicRuleSetupFacet,
} from "@langfuse/shared/topics/server";
import type {
  TopicEmbeddingConfig,
  TopicFacetRef,
  TopicRule,
  TopicRun,
} from "@langfuse/shared/topics";
import { resolveTraceIdleMs } from "../traceDispatch/traceReadiness";
import { seedTraceDispatch } from "../traceDispatch/traceRuleRecording";
import { currentRuleMap } from "./nightlyRefit";

export const TOPIC_RULE_SETUP_TICK_MS = 15_000;
const DAY_MS = 86_400_000;
const ENOUGH_SUMMARIES = 400;
const SETUP_TRACES = 500;
const SETTLED_SHARE = 0.9;
const STALL_MS = 60_000;
const STANDARD_FIT_MINIMUM = 100;
// Events-dispatch caches a project's rules for 15 s; earlier, a pod may drop the new rule.
const SEED_DELAY_MS = 20_000;
// Spreads seeded dispatch so up to SETUP_TRACES summaries do not hit the LLM at once.
const SEED_SPREAD_MS = 60_000;
// Summaries date from a trace's first event, which can precede the window.
const SPAN_MARGIN_MS = 5 * 60_000;
// Fails visibly before the setup keys expire after an hour.
const MAX_SETUP_MS = 50 * 60_000;
// A ClickHouse timeout or a Redis blip retries on the next tick before the setup fails.
const MAX_FAILED_TICKS = 3;

/** A setup that cannot continue, whatever the next tick brings. */
class SetupStopped extends Error {}

/** The rule was deleted before or during this tick; drop setup state instead of writing it back. */
class SetupDeleted extends Error {}

type SetupContext = {
  rule: TopicRule;
  embeddingConfig: TopicEmbeddingConfig;
};

const facetRefs = (facets: TopicRuleSetupFacet[]): TopicFacetRef[] =>
  facets.map(({ facetId, facetVersion }) => ({
    facetId,
    version: facetVersion,
  }));

const setupWindow = (setup: TopicRuleSetup, days: number, to: Date) => ({
  from: new Date(Date.parse(setup.startedAt) - days * DAY_MS - SPAN_MARGIN_MS),
  to,
});

/** Where fits and progress counts start; earlier than the window when a seeded trace started before it. */
const fitFrom = (setup: TopicRuleSetup, now: Date) =>
  setup.from
    ? new Date(setup.from)
    : setupWindow(setup, setup.days ?? TOPIC_SETUP_WINDOW_DAYS[0], now).from;

const isFinished = (status: TopicRun["status"] | null) =>
  status === "completed" || status === "failed" || status === "skipped";

/** Advances a rule's setup by one step; returns whether it is still active. */
export async function tickTopicRuleSetup(
  projectId: string,
  ruleId: string,
  now = new Date(),
): Promise<boolean> {
  const setup = await readTopicRuleSetup(projectId, ruleId);
  if (!setup || !isTopicRuleSetupActive(setup)) return false;
  let failure: SetupFailure | undefined;
  try {
    const context = await setupContext(setup);
    if (setup.phase === "selecting") await selectAndSeed(setup, context, now);
    if (setup.phase === "summarizing")
      await fitSettledFacets(setup, context, now);
    if (setup.phase === "fitting") failure = await followFits(setup, now);
    else if (setup.phase === "summarizing") await followRuns(setup);
    setup.failedTicks = 0;
    if (setup.phase !== "failed") setup.error = null;
  } catch (error) {
    if (error instanceof SetupDeleted) {
      await clearTopicRuleSetup(projectId, ruleId);
      return false;
    }
    setup.failedTicks = (setup.failedTicks ?? 0) + 1;
    setup.error = error instanceof Error ? error.message : String(error);
    if (
      error instanceof SetupStopped ||
      setup.failedTicks >= MAX_FAILED_TICKS
    ) {
      setup.phase = "failed";
      failure = error instanceof SetupStopped ? "stopped" : "tick_errors";
    }
    logger.warn("Topics rule setup tick failed", {
      projectId,
      ruleId,
      failedTicks: setup.failedTicks,
      error,
    });
  }
  // If the rule was deleted while this tick was running, drop Redis keys instead of writing state back.
  if (!(await getTopicRule(projectId, ruleId))) {
    await clearTopicRuleSetup(projectId, ruleId);
    return false;
  }
  await writeTopicRuleSetup(setup);
  const active = isTopicRuleSetupActive(setup);
  if (!active) recordOutcome(setup, now, failure);
  return active;
}

type SetupFailure = "stopped" | "tick_errors" | "fit_failed" | "timeout";

function builtMaps(built: number, facets: number): "all" | "partial" | "none" {
  if (built === 0) return "none";
  return built === facets ? "all" : "partial";
}

function recordOutcome(
  setup: TopicRuleSetup,
  now: Date,
  failure: SetupFailure | undefined,
) {
  const durationMs = now.getTime() - Date.parse(setup.startedAt);
  // A done setup can still leave facets without a map when their fits were skipped or failed.
  const built = setup.facets.filter(
    (facet) => facet.runStatus === "completed",
  ).length;
  const maps = builtMaps(built, setup.facets.length);
  recordIncrement("langfuse.topics.rule_setups", 1, {
    outcome: setup.phase,
    maps,
    ...(failure && { reason: failure }),
  });
  recordDistribution("langfuse.topics.rule_setup_duration_ms", durationMs, {
    outcome: setup.phase,
  });
  logger.info("Finished Topics rule setup", {
    projectId: setup.projectId,
    ruleId: setup.ruleId,
    outcome: setup.phase,
    maps,
    reason: failure,
    error: setup.error,
    durationMs,
    days: setup.days,
    seeded: setup.seededCount,
    facets: setup.facets.map((facet) => ({
      facetId: facet.facetId,
      state: facet.state,
      existing: facet.existingCount,
      settled: facet.settledCount,
      fit: facet.fit,
      runStatus: facet.runStatus,
    })),
  });
}

async function setupContext(setup: TopicRuleSetup): Promise<SetupContext> {
  const [rule, models] = await Promise.all([
    getTopicRuleForProcessing(setup.projectId, setup.ruleId),
    getEnabledTopicsModels([setup.projectId]),
  ]);
  if (!rule) throw new SetupDeleted();
  if (rule.enabled === false) throw new SetupStopped("The rule was paused.");
  const project = models.get(setup.projectId);
  if (!project) throw new SetupStopped("Automatic processing is off.");
  return {
    rule,
    embeddingConfig: {
      embeddingModel: project.embedding.model,
      embeddingDimensions: project.embedding.dimensions,
    },
  };
}

/**
 * Reuses the rule's maps and existing summaries; seeds only the shortfall into
 * trace dispatch, widening the window until enough traces are found.
 */
async function selectAndSeed(
  setup: TopicRuleSetup,
  { rule, embeddingConfig }: SetupContext,
  now: Date,
) {
  const { projectId } = setup;
  const facets = (await listTopicFacets(projectId)).flatMap((facet) => {
    const version = facet.versions[0]?.version;
    return version && rule.facetIds.includes(facet.id)
      ? [{ facetId: facet.id, version }]
      : [];
  });
  setup.facets = await Promise.all(
    facets.map(async (facet) => ({
      facetId: facet.facetId,
      facetVersion: facet.version,
      state: (await currentRuleMap(projectId, rule.id, facet, embeddingConfig))
        ? ("has_map" as const)
        : ("short" as const),
      existingCount: 0,
      settledCount: 0,
      completeCount: 0,
      grewAt: null,
      fit: null,
      runId: null,
      runStatus: null,
    })),
  );
  const open = setup.facets.filter((facet) => facet.state !== "has_map");
  let seeded: string[] = [];
  for (const days of open.length > 0 ? TOPIC_SETUP_WINDOW_DAYS : []) {
    setup.days = days;
    const window = setupWindow(setup, days, now);
    const matching =
      rule.filter.length > 0
        ? await topicMatchingTraceIdsQuery(
            { projectId, filter: rule.filter, ...window },
            prisma,
          )
        : undefined;
    if (matching === null) continue;
    const counts = await getTopicSetupSummaryCounts(
      projectId,
      facetRefs(open),
      embeddingConfig,
      window,
      matching,
    );
    for (const facet of open)
      facet.existingCount =
        counts.find(({ facetId }) => facetId === facet.facetId)?.count ?? 0;
    const fewest = Math.min(...open.map((facet) => facet.existingCount));
    if (fewest >= ENOUGH_SUMMARIES) {
      seeded = [];
      break;
    }
    const shortfall = SETUP_TRACES - fewest;
    // Every unsummarized match up to the shortfall; a random sample of it beyond.
    seeded = await getTopicSetupTraceIds({
      projectId,
      idleMs: await resolveTraceIdleMs(projectId),
      now,
      days,
      limit: shortfall,
      seed: rule.id,
      matching,
      summarized: { facets: facetRefs(open), embeddingConfig },
    });
    if (seeded.length >= shortfall) break;
  }
  for (const facet of open)
    facet.state = facet.existingCount >= ENOUGH_SUMMARIES ? "covered" : "short";
  const windowFrom = setupWindow(
    setup,
    setup.days ?? TOPIC_SETUP_WINDOW_DAYS[0],
    now,
  ).from;
  setup.from = windowFrom.toISOString();
  if (seeded.length > 0) {
    if (!(await getTopicRule(projectId, rule.id))) throw new SetupDeleted();
    await writeTopicRuleSetupTraces(setup, seeded);
    const bounds = await getTopicSetupTraceBounds({
      projectId,
      traceIds: seeded,
      from: windowFrom,
    });
    setup.from = new Date(
      Math.min(windowFrom.getTime(), ...bounds.map(({ minStart }) => minStart)),
    ).toISOString();
    // Seeded traces summarized before for a facet are summarized again; count them once.
    const previous = await countTopicTraceSummaries(
      projectId,
      facetRefs(open),
      embeddingConfig,
      seeded,
      new Date(0),
      fitFrom(setup, now),
    );
    for (const facet of open)
      facet.existingCount = Math.max(
        0,
        facet.existingCount -
          (previous.find(({ facetId }) => facetId === facet.facetId)
            ?.complete ?? 0),
      );
    await seedTraceDispatch(
      projectId,
      bounds,
      [rule.id],
      SEED_DELAY_MS,
      SEED_SPREAD_MS,
    );
  }
  setup.seededCount = seeded.length;
  for (const facet of open)
    if (facet.state === "covered")
      await startFit(setup, facet, { rule, embeddingConfig }, now);
  setup.phase = "summarizing";
  logger.info("Started Topics rule setup", {
    projectId,
    ruleId: rule.id,
    days: setup.days,
    seeded: seeded.length,
    facets: setup.facets.map(({ facetId, state, existingCount }) => ({
      facetId,
      state,
      existingCount,
    })),
  });
}

/** Fits each short facet once most seeded traces settled, its count stalled, or the deadline passed. */
async function fitSettledFacets(
  setup: TopicRuleSetup,
  context: SetupContext,
  now: Date,
) {
  const waiting = setup.facets.filter(
    (facet) => facet.state === "short" && !facet.runId,
  );
  if (waiting.length > 0) {
    const counts = await countTopicTraceSummaries(
      setup.projectId,
      facetRefs(waiting),
      context.embeddingConfig,
      await readTopicRuleSetupTraces(setup.projectId, setup.ruleId),
      new Date(setup.startedAt),
      fitFrom(setup, now),
    );
    for (const facet of waiting) {
      const count = counts.find(({ facetId }) => facetId === facet.facetId)!;
      if (count.settled > facet.settledCount) facet.grewAt = now.toISOString();
      facet.settledCount = count.settled;
      facet.completeCount = count.complete;
      const settled = facet.settledCount >= SETTLED_SHARE * setup.seededCount;
      // Measured from the first summary on, since seeds dispatch only after a delay.
      const stalled =
        facet.grewAt !== null &&
        now.getTime() - Date.parse(facet.grewAt) >= STALL_MS &&
        facet.existingCount + facet.completeCount >= STANDARD_FIT_MINIMUM;
      if (settled || stalled || now >= new Date(setup.deadlineAt))
        await startFit(setup, facet, context, now);
    }
  }
  if (setup.facets.every((facet) => facet.state === "has_map" || facet.runId))
    setup.phase = "fitting";
}

/**
 * One pending rule-owned run, as the nightly refit creates, on the queue ahead of
 * nightly fits. Its ID derives from the setup, so a retried tick reuses it.
 */
async function startFit(
  setup: TopicRuleSetup,
  facet: TopicRuleSetupFacet,
  { embeddingConfig }: SetupContext,
  now: Date,
) {
  const ref = { facetId: facet.facetId, version: facet.facetVersion };
  const id = createHash("sha256")
    .update(
      JSON.stringify([
        "rule-setup",
        setup.ruleId,
        ref,
        embeddingConfig,
        setup.startedAt,
      ]),
    )
    .digest("hex")
    .slice(0, 48);
  const run = (await getTopicRun(setup.projectId, id)) ?? (await createFit());
  facet.fit = run.config.exploratory === true ? "small_sample" : "standard";
  facet.runId = run.id;
  facet.runStatus = run.status;
  if (run.status === "pending")
    await enqueueTopicRuleRefit(setup.projectId, run.id);

  async function createFit() {
    const smallSample =
      facet.existingCount + facet.completeCount < STANDARD_FIT_MINIMUM;
    try {
      return await createTopicRun({
        id,
        projectId: setup.projectId,
        facetId: facet.facetId,
        facetVersion: facet.facetVersion,
        ruleId: setup.ruleId,
        config: {
          embeddingModel: embeddingConfig.embeddingModel,
          dimensions: embeddingConfig.embeddingDimensions,
          // The fit loads a stable sample of the rule's summaries in this window.
          timeRange: {
            from: fitFrom(setup, now).toISOString(),
            to: now.toISOString(),
          },
          ...(smallSample ? { exploratory: true } : {}),
          // The nightly refit then picks up seeded summaries that finish later.
          ...(smallSample ||
          (facet.state === "short" && facet.settledCount < setup.seededCount)
            ? { provisional: true }
            : {}),
        },
      });
    } catch (error) {
      if (error instanceof LangfuseNotFoundError) throw new SetupDeleted();
      throw error;
    }
  }
}

/** Copies each fit's status; re-enqueues a pending one, whose job may have been lost. */
async function followRuns(setup: TopicRuleSetup) {
  const runs = new Map<string, TopicRun | null>();
  for (const facet of setup.facets) {
    if (!facet.runId) continue;
    const run = await getTopicRun(setup.projectId, facet.runId);
    runs.set(facet.runId, run);
    facet.runStatus = run?.status ?? "failed";
    // The job ID is the run ID, so this adds nothing while the job exists.
    if (run?.status === "pending")
      await enqueueTopicRuleRefit(setup.projectId, run.id);
  }
  return runs;
}

/**
 * Done once every fit finished. Failed only when no fit completed and one
 * failed or was skipped with a pause error. Too few traces is not a failure.
 */
async function followFits(
  setup: TopicRuleSetup,
  now: Date,
): Promise<SetupFailure | undefined> {
  const runs = await followRuns(setup);
  const fits = setup.facets.filter((facet) => facet.runId);
  if (fits.every((facet) => isFinished(facet.runStatus))) {
    const failed = fits.find(
      (facet) =>
        facet.runStatus === "failed" ||
        (facet.runStatus === "skipped" && runs.get(facet.runId!)?.error),
    );
    if (failed && !fits.some((facet) => facet.runStatus === "completed")) {
      setup.phase = "failed";
      setup.error =
        runs.get(failed.runId!)?.error ??
        "The first topics could not be built.";
      return "fit_failed";
    }
    setup.phase = "done";
  } else if (now.getTime() - Date.parse(setup.startedAt) > MAX_SETUP_MS) {
    setup.phase = "failed";
    setup.error = "The first topics did not finish in time.";
    return "timeout";
  }
}
