import {
  createTrace,
  createObservation,
  createTraceScore,
  createTracesCh,
  createObservationsCh,
  createScoresCh,
  createEventsCh,
  EventRecordInsertType,
  ObservationRecordInsertType,
  ScoreRecordInsertType,
  TraceRecordInsertType,
} from "../../../src/server";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { jitter, Rng, utcDayStartMs } from "./rng";
import {
  chunk,
  ScenarioContext,
  ScenarioDefinition,
  SeedError,
  SeedSummary,
} from "./types";
import { countRows, traceLink, tracesListLink } from "./verify";

// Score names deliberately containing SPACES (and mixed case) to exercise the
// filter sidebar + grammar search bar with names the grammar must quote, e.g.
// `scores."Rouge Score">=1` / `traceScores."Hallucination Check":faithful`.
// Observation-level scores surface under the `scores.` grammar prefix;
// trace-level scores under `traceScores.`. Both numeric and categorical are
// covered. One no-space score ("accuracy") is included as a control.
const OBSERVATION_NUMERIC_SCORES = [
  "Rouge Score",
  "Score With A Space",
] as const;
const OBSERVATION_CATEGORICAL_SCORE = "Answer Relevancy";
const OBSERVATION_CATEGORIES = [
  "relevant",
  "partially relevant",
  "irrelevant",
] as const;
const TRACE_NUMERIC_SCORE = "Faithfulness Score";
const TRACE_NUMERIC_CONTROL_SCORE = "accuracy"; // no space — control
const TRACE_CATEGORICAL_SCORE = "Hallucination Check";
const TRACE_CATEGORIES = ["faithful", "hallucinated"] as const;

// Dual-level names: the SAME score name exists at BOTH observation and trace
// level on every trace (LFE-10596 edge case — one `scores.<name>` entry with
// both level tags; the level-agnostic filter matches either level). Values are
// split by level so a threshold demonstrates the union: observation-level
// `confidence` stays < 0.5 while trace-level is >= 0.5, so
// `scores.confidence:>0.5` matches ONLY via the trace side; likewise
// `scores.verdict:pass` exists only at trace level while "fail" is
// observation-only ("borderline" occurs at both).
const DUAL_NUMERIC_SCORE = "confidence";
const DUAL_CATEGORICAL_SCORE = "verdict";
const DUAL_OBSERVATION_CATEGORIES = ["fail", "borderline"] as const;
const DUAL_TRACE_CATEGORIES = ["pass", "borderline"] as const;

// Cross-TYPE name collision: the same name used for a NUMERIC score at
// observation level and an unrelated CATEGORICAL score at trace level. Level
// provenance is data-type-scoped (LFE-10596): the Numeric facet must tag
// "grade" Observation-only, the Categorical facet Trace-only, while the
// search bar's merged `scores.grade` suggestion shows both.
const CROSS_TYPE_SCORE = "grade";
const CROSS_TYPE_TRACE_CATEGORIES = ["A", "B", "C"] as const;

// Filter vocabulary for the events query-AST replay: keys and values the
// score, boolean, category, and metadata filters match on. Each is rotated by
// a stateless per-trace index (not rng), so every value appears at the default
// trace count. `quality` and `sentiment` exist at both levels; `safe` is a
// BOOLEAN score (its string must be True/False, or score_booleans can never
// match it); `correct` is observation-level only.
const OBSERVATION_QUALITY_VALUES = [0.25, 0.5, 0.9] as const;
const OBSERVATION_RELEVANCE_VALUES = [0, 0.9, 1] as const;
const OBSERVATION_SENTIMENTS = ["positive", "negative", "neutral"] as const;
const TRACE_QUALITY_VALUES = [0, 0.25, 0.5, 0.9, 1] as const;
const TRACE_SENTIMENTS = ["positive", "negative", "neutral"] as const;
// `tier` metadata: traces without the key cover the "is not set" side.
const TRACE_TIERS = ["gold", "silver", undefined] as const;

// Child shapes rotate per trace. The primary observation is always a GENERATION
// (it carries the scores). A GENERATION shape names the primary; a SPAN or
// EVENT shape becomes a child of the primary, and the primary is then named
// `answer-generation`.
const OBSERVATION_SHAPES = [
  { type: "GENERATION", name: "answer-generation" },
  { type: "GENERATION", name: "golden" },
  { type: "SPAN", name: "answer-golden" },
  { type: "EVENT", name: "x-ray-answer" },
] as const;

// Content rotates with the observation shape: "golden" in input and output,
// "naïve" (non-ASCII) in input, and a plain variant for the rest.
const CONTENT_VARIANTS = [
  {
    question: "What is Langfuse used for?",
    answer: "Langfuse is an LLM engineering platform.",
  },
  {
    question: "golden question: what is Langfuse used for?",
    answer: "golden answer: Langfuse is an LLM engineering platform.",
  },
  {
    question: "naïve question: what is Langfuse used for?",
    answer: "Langfuse is an LLM engineering platform.",
  },
  {
    question: "What is Langfuse used for?",
    answer: "Langfuse is an LLM engineering platform.",
  },
] as const;

const TRACE_NAMES = [
  "qa-eval-run",
  "summarize-doc",
  "rag-answer",
  "classify-intent",
  "naïve-summarize",
] as const;

// The factory fills generation-only fields (model, prompt, usage, cost) and a
// default metadata block. SPAN, EVENT and RETRIEVER rows must not carry them,
// or the model, prompt and cost filters match them.
const NON_GENERATION_DEFAULTS = {
  metadata: {},
  provided_model_name: null,
  internal_model_id: null,
  model_parameters: null,
  total_cost: null,
  prompt_id: null,
  prompt_name: null,
  prompt_version: null,
  provided_usage_details: {},
  provided_cost_details: {},
  usage_details: {},
  cost_details: {},
  tool_definitions: {},
  tool_calls: [],
  tool_call_names: [],
};

// Models a production edge: an outdated SDK that only posts scores (e.g. a CI
// eval job) while tracing runs through a current SDK. Detection must flag it,
// but its key renders as plain text in the migration panel — events_core has
// no rows for it, so an events-table evidence link would open an empty result
// (LFE-14859). Applied to the scores of python-current traces below.
const SCORES_ONLY_ATTRIBUTION = {
  key: "python-scores-only",
  ingestion_sdk_name: "python",
  ingestion_sdk_version: "4.5.0",
} as const;

const SDK_ATTRIBUTION_PROFILES = [
  {
    key: "python-legacy",
    ingestion_sdk_name: "python",
    ingestion_sdk_version: "4.6.9",
  },
  {
    key: "python-current",
    ingestion_sdk_name: "python",
    ingestion_sdk_version: "4.7.1",
  },
  {
    key: "javascript-legacy",
    ingestion_sdk_name: "@langfuse/tracing",
    ingestion_sdk_version: "5.3.9",
  },
  {
    key: "javascript-current",
    ingestion_sdk_name: "@langfuse/tracing",
    ingestion_sdk_version: "5.4.1",
  },
] as const;

// Per-trace score counts (see the dry-run counts): 11 observation-level and 9
// trace-level scores, plus one observation-level score on the v4 root span.
const SCORES_PER_TRACE = 20;

// Environment rotates on floor(t / 4) so it is independent of the observation
// shape (t % 4); `staging` sits outside the environment filter pool.
const environmentForTrace = (t: number, base: string): string => {
  if (t % 5 === 4) return "staging";
  if (Math.floor(t / 4) % 2 === 1) return "production";
  return base;
};

const run = async (
  ctx: ScenarioContext,
  params: Record<string, string | number | boolean>,
): Promise<SeedSummary> => {
  const startedAt = Date.now();
  const traceCount = Math.max(1, Number(params.traces ?? 24));
  const withV4 = params.v4 === true;
  // Score-less child observations: an EVENT for every fourth trace (t % 4 === 3)
  // and a RETRIEVER for every sixth (t % 6 === 5). RETRIEVER sits outside the
  // filter type pool, so `type none of <pool>` has rows to match.
  const bareCount = Math.floor(traceCount / 4) + Math.floor(traceCount / 6);
  const shapeChildCount = Array.from(
    { length: traceCount },
    (_, t) => OBSERVATION_SHAPES[t % OBSERVATION_SHAPES.length]!,
  ).filter((shape) => shape.type !== "GENERATION").length;

  // Anchor on utcDayStartMs() (today's UTC midnight), NOT Date.now(): these
  // timestamps land in ClickHouse ORDER BY keys, and the seeder contract
  // requires them to be deterministic so re-runs with the same flags overwrite
  // in place (a wall-clock anchor would shift every row and duplicate under
  // ReplacingMergeTree). The window spans the 6h before midnight; jitter()
  // (stateless) adds per-row variation.
  const windowMs = 6 * 60 * 60 * 1000;
  const endMs = utcDayStartMs();
  const startMs = endMs - windowMs;
  const stepMs = windowMs / traceCount;
  // The trace-detail link's `?timestamp=` hint must match trace[0]'s actual
  // timestamp (window START + jitter), not the window END — the detail page
  // prunes by `toDate(timestamp)`, so a different-day hint 404s.
  const firstTraceTimestamp = startMs + jitter(ctx.seed, 0, 1000);

  if (ctx.dryRun) {
    return {
      scenario: "scored-traces",
      target: "clickhouse",
      params,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceIds: [`${ctx.idPrefix}-t0`],
      sessionIds: [],
      counts: {
        traces: traceCount,
        observations: traceCount + shapeChildCount + bareCount,
        // SCORES_PER_TRACE per trace (incl. the dual-level `confidence`/`verdict`
        // pair present at both levels and the cross-type `grade` collision),
        // plus one obs-level score on the v4 root span (mixed-level root)
        scores: traceCount * (withV4 ? SCORES_PER_TRACE + 1 : SCORES_PER_TRACE),
        events: withV4 ? traceCount * 2 + shapeChildCount + bareCount : 0,
      },
      verified: {},
      links: [
        tracesListLink(ctx),
        traceLink(ctx, `${ctx.idPrefix}-t0`, firstTraceTimestamp),
      ],
      dryRun: true,
      durationMs: Date.now() - startedAt,
    };
  }

  const rng = new Rng(ctx.seed);
  const traces: TraceRecordInsertType[] = [];
  const observations: ObservationRecordInsertType[] = [];
  const scores: ScoreRecordInsertType[] = [];
  const events: EventRecordInsertType[] = [];

  for (let t = 0; t < traceCount; t++) {
    const scoreStartIndex = scores.length;
    const sdkAttribution =
      SDK_ATTRIBUTION_PROFILES[t % SDK_ATTRIBUTION_PROFILES.length]!;
    const ingestionAttribution = {
      ingestion_api_key: `pk-lf-seed-${ctx.idPrefix}-${sdkAttribution.key}`,
      ingestion_sdk_name: sdkAttribution.ingestion_sdk_name,
      ingestion_sdk_version: sdkAttribution.ingestion_sdk_version,
    };
    const traceId = `${ctx.idPrefix}-t${t}`;
    const timestamp =
      startMs + Math.floor(t * stepMs) + jitter(ctx.seed, t, 1000);
    const environment = environmentForTrace(t, ctx.environment);
    const tier = TRACE_TIERS[t % TRACE_TIERS.length];
    const shape = OBSERVATION_SHAPES[t % OBSERVATION_SHAPES.length]!;
    const content = CONTENT_VARIANTS[t % CONTENT_VARIANTS.length]!;

    const trace = createTrace({
      id: traceId,
      project_id: ctx.projectId,
      environment,
      session_id: null,
      timestamp,
      name: rng.pick(TRACE_NAMES),
      user_id: `user-${ctx.idPrefix}-${t % 6}`,
      tags: ["seed", "scored-traces"],
      public: false,
      bookmarked: false,
      metadata: {
        scenario: "scored-traces",
        ...(tier ? { tier } : {}),
      },
      input: JSON.stringify({ question: content.question }),
      output: content.answer,
      created_at: Date.now(),
      updated_at: Date.now(),
      event_ts: Date.now(),
    });
    traces.push(trace);

    const obsId = `${traceId}-o0`;
    const shapeChild = shape.type === "GENERATION" ? null : shape;
    const observation = createObservation({
      id: obsId,
      trace_id: traceId,
      project_id: ctx.projectId,
      environment,
      type: "GENERATION",
      parent_observation_id: null,
      name: shape.type === "GENERATION" ? shape.name : "answer-generation",
      start_time: timestamp,
      end_time: timestamp + rng.int(300, 3000),
      completion_start_time: timestamp + rng.int(90, 250),
      level: "DEFAULT",
      status_message: null,
      input: JSON.stringify({ prompt: content.question }),
      output: content.answer,
      created_at: Date.now(),
      updated_at: Date.now(),
      event_ts: Date.now(),
    });
    observations.push(observation);

    if (shapeChild) {
      const child = createObservation({
        ...NON_GENERATION_DEFAULTS,
        id: `${traceId}-c0`,
        trace_id: traceId,
        project_id: ctx.projectId,
        environment,
        type: shapeChild.type,
        parent_observation_id: obsId,
        name: shapeChild.name,
        start_time: timestamp,
        end_time: timestamp + 100,
        completion_start_time: null,
        level: "DEFAULT",
        status_message: null,
        input: "",
        output: "",
        created_at: Date.now(),
        updated_at: Date.now(),
        event_ts: Date.now(),
      });
      observations.push(child);
      if (withV4) {
        events.push({
          ...observationToEvent(child, trace),
          ...ingestionAttribution,
        });
      }
    }

    // Observation-level scores (-> `scores.<name>` in the grammar).
    for (const name of OBSERVATION_NUMERIC_SCORES) {
      scores.push(
        createTraceScore({
          id: `${obsId}-score-${name}`,
          project_id: ctx.projectId,
          trace_id: traceId,
          observation_id: obsId,
          environment,
          name,
          value: Math.round(rng.next() * 100) / 100,
          data_type: "NUMERIC",
          source: "EVAL",
          comment: null,
          metadata: {},
          timestamp,
        }),
      );
    }
    scores.push(
      createTraceScore({
        id: `${obsId}-score-${OBSERVATION_CATEGORICAL_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: OBSERVATION_CATEGORICAL_SCORE,
        value: 0,
        string_value: rng.pick(OBSERVATION_CATEGORIES),
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    // Cross-type collision, observation side: NUMERIC "grade".
    scores.push(
      createTraceScore({
        id: `${obsId}-score-${CROSS_TYPE_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: CROSS_TYPE_SCORE,
        value: Math.round(rng.next() * 100) / 100,
        data_type: "NUMERIC",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      // Cross-type collision, trace side: CATEGORICAL "grade".
      createTraceScore({
        id: `${traceId}-score-${CROSS_TYPE_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: CROSS_TYPE_SCORE,
        value: 0,
        string_value: rng.pick(CROSS_TYPE_TRACE_CATEGORIES),
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    // Dual-level pair, observation side: confidence < 0.5; verdict never "pass".
    scores.push(
      createTraceScore({
        id: `${obsId}-score-${DUAL_NUMERIC_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: DUAL_NUMERIC_SCORE,
        value: Math.round(rng.next() * 49) / 100,
        data_type: "NUMERIC",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${obsId}-score-${DUAL_CATEGORICAL_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: DUAL_CATEGORICAL_SCORE,
        value: 0,
        string_value: rng.pick(DUAL_OBSERVATION_CATEGORIES),
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    // Filter vocabulary, observation side (-> `scores_avg`, `score_categories`,
    // `score_booleans`).
    scores.push(
      createTraceScore({
        id: `${obsId}-score-quality`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: "quality",
        value:
          OBSERVATION_QUALITY_VALUES[t % OBSERVATION_QUALITY_VALUES.length]!,
        data_type: "NUMERIC",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${obsId}-score-relevance`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: "relevance",
        value:
          OBSERVATION_RELEVANCE_VALUES[
            t % OBSERVATION_RELEVANCE_VALUES.length
          ]!,
        data_type: "NUMERIC",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${obsId}-score-sentiment`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: "sentiment",
        value: 0,
        string_value:
          OBSERVATION_SENTIMENTS[t % OBSERVATION_SENTIMENTS.length]!,
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${obsId}-score-safe`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: "safe",
        value: t % 5 < 2 ? 1 : 0,
        string_value: t % 5 < 2 ? "True" : "False",
        data_type: "BOOLEAN",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${obsId}-score-correct`,
        project_id: ctx.projectId,
        trace_id: traceId,
        observation_id: obsId,
        environment,
        name: "correct",
        value: Math.floor(t / 3) % 2 === 0 ? 1 : 0,
        string_value: Math.floor(t / 3) % 2 === 0 ? "True" : "False",
        data_type: "BOOLEAN",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    // Trace-level scores (-> `traceScores.<name>` in the grammar). These are the
    // eval-style scores attached to the whole trace (observation_id stays null).
    for (const name of [TRACE_NUMERIC_SCORE, TRACE_NUMERIC_CONTROL_SCORE]) {
      scores.push(
        createTraceScore({
          id: `${traceId}-score-${name}`,
          project_id: ctx.projectId,
          trace_id: traceId,
          environment,
          name,
          value: Math.round(rng.next() * 100) / 100,
          data_type: "NUMERIC",
          source: "EVAL",
          comment: null,
          metadata: {},
          timestamp,
        }),
      );
    }
    scores.push(
      createTraceScore({
        id: `${traceId}-score-${TRACE_CATEGORICAL_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: TRACE_CATEGORICAL_SCORE,
        value: 0,
        string_value: rng.pick(TRACE_CATEGORIES),
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    // Dual-level pair, trace side: confidence >= 0.5; verdict can be "pass".
    scores.push(
      createTraceScore({
        id: `${traceId}-score-${DUAL_NUMERIC_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: DUAL_NUMERIC_SCORE,
        value: (50 + Math.round(rng.next() * 50)) / 100,
        data_type: "NUMERIC",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${traceId}-score-${DUAL_CATEGORICAL_SCORE}`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: DUAL_CATEGORICAL_SCORE,
        value: 0,
        string_value: rng.pick(DUAL_TRACE_CATEGORIES),
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    // Filter vocabulary, trace side (-> `trace_scores_avg`,
    // `trace_score_categories`, `trace_score_booleans`).
    scores.push(
      createTraceScore({
        id: `${traceId}-score-quality`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: "quality",
        value: TRACE_QUALITY_VALUES[t % TRACE_QUALITY_VALUES.length]!,
        data_type: "NUMERIC",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${traceId}-score-sentiment`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: "sentiment",
        value: 0,
        string_value: TRACE_SENTIMENTS[t % TRACE_SENTIMENTS.length]!,
        data_type: "CATEGORICAL",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
      createTraceScore({
        id: `${traceId}-score-safe`,
        project_id: ctx.projectId,
        trace_id: traceId,
        environment,
        name: "safe",
        value: t % 5 >= 2 ? 1 : 0,
        string_value: t % 5 >= 2 ? "True" : "False",
        data_type: "BOOLEAN",
        source: "EVAL",
        comment: null,
        metadata: {},
        timestamp,
      }),
    );

    if (withV4) {
      const traceEvent = {
        ...traceToEvent(trace),
        ...ingestionAttribution,
      };
      events.push(traceEvent);
      events.push({
        ...observationToEvent(observation, trace),
        ...ingestionAttribution,
      });

      // Observation-level score attached to the v4 ROOT span (`t-<traceId>`):
      // the root's inline chips then MIX trace-level and observation-level
      // scores — the shape where per-chip level tags must appear (a
      // single-level node shows none). v4-only: in the v3 rendering no
      // observation has this id, so the score would simply not display there.
      scores.push(
        createTraceScore({
          id: `${traceId}-root-score-${DUAL_NUMERIC_SCORE}`,
          project_id: ctx.projectId,
          trace_id: traceId,
          observation_id: traceEvent.span_id,
          environment,
          name: DUAL_NUMERIC_SCORE,
          value: Math.round(rng.next() * 49) / 100,
          data_type: "NUMERIC",
          source: "EVAL",
          comment: null,
          metadata: {},
          timestamp,
        }),
      );
    }

    // python-current traces post their scores through the scores-only legacy
    // SDK (see SCORES_ONLY_ATTRIBUTION); every other profile scores through
    // the same SDK that traced.
    const scoreAttribution =
      sdkAttribution.key === "python-current"
        ? {
            ingestion_api_key: `pk-lf-seed-${ctx.idPrefix}-${SCORES_ONLY_ATTRIBUTION.key}`,
            ingestion_sdk_name: SCORES_ONLY_ATTRIBUTION.ingestion_sdk_name,
            ingestion_sdk_version:
              SCORES_ONLY_ATTRIBUTION.ingestion_sdk_version,
          }
        : ingestionAttribution;
    for (const score of scores.slice(scoreStartIndex)) {
      Object.assign(score, scoreAttribution);
    }

    // Score-less children (see bareCount). The EVENT one keeps scores_avg null
    // on at least one row, which the `is null` filter needs.
    const bareChildren: Array<{
      suffix: string;
      type: "EVENT" | "RETRIEVER";
      name: string;
    }> = [];
    if (t % 4 === 3) {
      bareChildren.push({ suffix: "o1", type: "EVENT", name: "x-ray-bare" });
    }
    if (t % 6 === 5) {
      bareChildren.push({
        suffix: "o2",
        type: "RETRIEVER",
        name: "retrieve-docs",
      });
    }
    for (const child of bareChildren) {
      const bare = createObservation({
        ...NON_GENERATION_DEFAULTS,
        id: `${traceId}-${child.suffix}`,
        trace_id: traceId,
        project_id: ctx.projectId,
        environment,
        type: child.type,
        parent_observation_id: null,
        name: child.name,
        start_time: timestamp,
        end_time: timestamp,
        completion_start_time: null,
        level: "DEFAULT",
        status_message: null,
        input: "",
        output: "",
        created_at: Date.now(),
        updated_at: Date.now(),
        event_ts: Date.now(),
      });
      observations.push(bare);
      if (withV4) {
        events.push({
          ...observationToEvent(bare, trace),
          ...ingestionAttribution,
        });
      }
    }
  }

  const counts: Record<string, number> = {
    traces: traces.length,
    observations: observations.length,
    scores: scores.length,
    events: events.length,
  };

  ctx.log(
    `writing ${traces.length} traces, ${observations.length} observations, ${scores.length} scores${withV4 ? `, ${events.length} events` : ""}`,
  );
  for (const batch of chunk(traces, 1000)) {
    await createTracesCh(batch);
  }
  for (const batch of chunk(observations, 1000)) {
    await createObservationsCh(batch);
  }
  for (const batch of chunk(scores, 1000)) {
    await createScoresCh(batch);
  }
  for (const batch of chunk(events, 500)) {
    await createEventsCh(batch);
  }

  // uniqExact(id): count() would see pre-merge ReplacingMergeTree duplicates
  // after re-runs with the same id prefix.
  const traceIds = traces.map((tr) => tr.id);
  const verified: Record<string, number> = {
    traces: await countRows(
      "traces",
      `project_id = {projectId: String} AND id IN {traceIds: Array(String)}`,
      { projectId: ctx.projectId, traceIds },
      "uniqExact(id)",
    ),
    scores: await countRows(
      "scores",
      `project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)}`,
      { projectId: ctx.projectId, traceIds },
      "uniqExact(id)",
    ),
  };
  if (withV4) {
    verified.events = await countRows(
      "events_full",
      `project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)}`,
      { projectId: ctx.projectId, traceIds },
      "uniqExact(span_id)",
    );
  }

  if (verified.traces < traces.length) {
    throw new SeedError(
      `Readback mismatch: expected ${traces.length} traces, found ${verified.traces}`,
    );
  }
  if (verified.scores < scores.length) {
    throw new SeedError(
      `Readback mismatch: expected ${scores.length} scores, found ${verified.scores}`,
    );
  }
  if (withV4 && verified.events < events.length) {
    throw new SeedError(
      `Readback mismatch: expected ${events.length} events_full rows, found ${verified.events}`,
    );
  }

  return {
    scenario: "scored-traces",
    target: "clickhouse",
    params,
    projectId: ctx.projectId,
    environment: ctx.environment,
    traceIds: traceIds.slice(0, 5),
    sessionIds: [],
    counts,
    verified,
    links: [
      tracesListLink(ctx),
      traceLink(ctx, traces[0].id, firstTraceTimestamp),
    ],
    dryRun: false,
    durationMs: Date.now() - startedAt,
  };
};

export const scoredTracesScenario: ScenarioDefinition = {
  name: "scored-traces",
  description:
    'Standalone traces with mixed current/legacy Python and JavaScript SDK attribution, each carrying numeric + categorical scores whose names contain SPACES (e.g. "Rouge Score") at observation and trace level, plus DUAL-LEVEL names ("confidence", "verdict") that exist at BOTH levels on the same trace — observation confidence < 0.5 <= trace confidence, verdict "pass" trace-only — for the level-agnostic scores filter + ScoreTag edge case (LFE-10596). Also rotates filter vocabulary: quality/relevance numerics, sentiment categories, safe/correct booleans, tier metadata, production and default environments, EVENT/SPAN types, and a score-less child for the null filter.',
  supportsV4: true,
  flags: [
    {
      flag: "traces",
      type: "number",
      default: 24,
      description: "number of standalone traces to create",
    },
    {
      flag: "v4",
      type: "boolean",
      default: false,
      description:
        "also mirror traces/observations into v4 events_full/events_core",
    },
  ],
  run,
};
