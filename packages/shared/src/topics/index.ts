import { z } from "zod";
import { InvalidRequestError } from "../errors/InvalidRequestError";
import { singleFilterList } from "../interfaces/filters";
import { EvalTargetObject } from "../features/evals/types";
import { validateEvaluatorFiltersForTarget } from "../features/evals/validateEvaluatorFilters";
import { DEFAULT_TOPIC_FACETS } from "./default-facets";

export {
  BUILT_IN_TOPIC_FACETS,
  DEFAULT_TOPIC_FACETS,
  latestReleasedBuiltInTopicFacetVersion,
  resolveBuiltInTopicFacetUpdate,
  type BuiltInTopicFacet,
  type BuiltInTopicFacetVersion,
  type TopicFacetUpdate,
} from "./default-facets";

const BUILT_IN_FACET_ORDER = new Map<string, number>(
  DEFAULT_TOPIC_FACETS.map((facet, index) => [facet.name, index]),
);

function facetRank(facet: { name: string; isBuiltIn: boolean }) {
  if (!facet.isBuiltIn) return BUILT_IN_FACET_ORDER.size + 1;
  return BUILT_IN_FACET_ORDER.get(facet.name) ?? BUILT_IN_FACET_ORDER.size;
}

/** Built-in presets in `DEFAULT_TOPIC_FACETS` order first; other facets keep their existing order. */
export function sortTopicFacets<T extends { name: string; isBuiltIn: boolean }>(
  facets: readonly T[],
): T[] {
  return [...facets].sort((a, b) => facetRank(a) - facetRank(b));
}

/** Orders `{ facetId }` items to match `facets`, keeping unknown IDs last. */
export function orderByFacetIds<T extends { facetId: string }>(
  items: readonly T[],
  facets: readonly { id: string }[],
): T[] {
  const rank = new Map(facets.map((facet, index) => [facet.id, index]));
  return [...items].sort(
    (a, b) =>
      (rank.get(a.facetId) ?? facets.length) -
      (rank.get(b.facetId) ?? facets.length),
  );
}

/** Topic filter column: key is the facet name, values are stable topic IDs (with name fallback for legacy URLs). */
const TOPIC_FILTER_COLUMN = "topics";

export function isTopicFilter<T extends { type: string; column: string }>(
  filter: T,
): filter is Extract<T, { type: "categoryOptions" }> {
  return (
    filter.type === "categoryOptions" && filter.column === TOPIC_FILTER_COLUMN
  );
}

/**
 * Builds labeled topic filter options keyed by stable topic ID. Unique names
 * display as-is; duplicate names append `(<qualifier>)` when provided (e.g. a
 * rule name across multi-rule maps) and fall back to `(<id>)` only when a
 * collision still remains, so filter display labels stay 1:1 with topic IDs.
 */
export function buildTopicFilterOptions(
  topics: readonly { id: string; name: string; qualifier?: string }[],
): { value: string; displayValue: string }[] {
  const unique: { id: string; name: string; qualifier?: string }[] = [];
  const seenIds = new Set<string>();
  for (const topic of topics) {
    if (seenIds.has(topic.id)) continue;
    seenIds.add(topic.id);
    unique.push(topic);
  }
  const nameCounts = new Map<string, number>();
  for (const topic of unique) {
    nameCounts.set(topic.name, (nameCounts.get(topic.name) ?? 0) + 1);
  }
  const candidates = unique.map((topic) => {
    if ((nameCounts.get(topic.name) ?? 0) === 1) return topic.name;
    return topic.qualifier ? `${topic.name} (${topic.qualifier})` : null;
  });
  const candidateCounts = new Map<string, number>();
  for (const candidate of candidates) {
    if (candidate !== null) {
      candidateCounts.set(candidate, (candidateCounts.get(candidate) ?? 0) + 1);
    }
  }
  const taken = new Set(
    candidates.filter(
      (candidate): candidate is string =>
        candidate !== null && candidateCounts.get(candidate) === 1,
    ),
  );
  return unique.map((topic, index) => {
    const candidate = candidates[index];
    if (candidate !== null && candidateCounts.get(candidate) === 1) {
      return { value: topic.id, displayValue: candidate };
    }
    const base = candidate ?? topic.name;
    let displayValue = `${base} (${topic.id})`;
    while (taken.has(displayValue)) displayValue += ` (${topic.id})`;
    taken.add(displayValue);
    return { value: topic.id, displayValue };
  });
}

/** Batch jobs read without topic membership, so they must not drop a topic filter silently. */
export const TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE =
  "Topic filters can't be used for batch exports or actions yet. Remove the topic filter and try again.";

export const topicIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);
export const crossFacetTopicFilterSchema = z.object({
  facetId: topicIdSchema,
  operator: z.enum(["any of", "none of"]),
  topicIds: z.array(z.string().min(1)).min(1).max(200),
});
export type CrossFacetTopicFilter = z.infer<typeof crossFacetTopicFilterSchema>;
/** The longest time range any Topics read or update accepts. */
export const TOPICS_MAX_TIME_RANGE_MS = 93 * 86_400_000;
/** One-off runs select traces from at most 30 days; larger windows get slow on high-volume projects. */
export const TOPICS_MAX_SELECTION_RANGE_MS = 30 * 86_400_000;
/** How long a live map waits after a manual refresh before the next one may start. */
export const TOPIC_RULE_REFRESH_COOLDOWN_MS = 15 * 60_000;
export const topicTimeRangeSchema = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine(({ from, to }) => from < to, {
    message: "Choose an end time after the start time.",
    path: ["to"],
  });
export type TopicTimeRange = z.infer<typeof topicTimeRangeSchema>;
export const TOPICS_MIN_EMBEDDING_DIMENSIONS = 64;
/** Every stored summary keeps a vector of this size, so larger ones grow the embeddings table too much. */
export const TOPICS_MAX_EMBEDDING_DIMENSIONS = 2048;
export const topicEmbeddingConfigSchema = z.object({
  embeddingModel: z.string().trim().min(1).optional(),
  embeddingDimensions: z
    .number()
    .int("Embedding dimensions must be a whole number.")
    .min(
      TOPICS_MIN_EMBEDDING_DIMENSIONS,
      `Use at least ${TOPICS_MIN_EMBEDDING_DIMENSIONS} embedding dimensions.`,
    )
    .max(
      TOPICS_MAX_EMBEDDING_DIMENSIONS,
      `Use at most ${TOPICS_MAX_EMBEDDING_DIMENSIONS.toLocaleString("en-US")} embedding dimensions.`,
    )
    .default(1024),
});
export type TopicEmbeddingConfig = z.infer<typeof topicEmbeddingConfigSchema>;

export const TOPICS_MODEL_SLOTS = [
  "summary",
  "embedding",
  "clustering",
] as const;
export type TopicsModelSlotName = (typeof TOPICS_MODEL_SLOTS)[number];
export const TOPICS_MODEL_SLOT_DETAILS: Record<
  TopicsModelSlotName,
  { label: string; recommendation: string }
> = {
  summary: {
    label: "Facet summaries",
    recommendation:
      "A small, fast model such as GPT-6 Luna. It runs once per trace.",
  },
  embedding: {
    label: "Embeddings",
    recommendation:
      "An embedding model such as text-embedding-3-small or Cohere Embed v4. It cannot be changed once summaries are embedded.",
  },
  clustering: {
    label: "Topic clustering",
    recommendation:
      "Names and describes each topic when topics are updated. Use a stronger model such as GPT-5.6 Terra, or Claude Sonnet through Amazon Bedrock.",
  },
};
// Like evals: the provider name picks the project's connection, else its organization's.
const topicsModelSlotSchema = z.object({
  provider: z.string().min(1),
  model: z.string().trim().min(1).max(256),
});
export const topicsModelSettingsSchema = z.object({
  summary: topicsModelSlotSchema.nullable(),
  embedding: topicsModelSlotSchema.nullable(),
  embeddingDimensions:
    topicEmbeddingConfigSchema.shape.embeddingDimensions.unwrap(),
  clustering: topicsModelSlotSchema.nullable(),
});
export type TopicsModelSettings = z.infer<typeof topicsModelSettingsSchema>;
export const topicProcessingConfigSchema = z.object({
  maxOutputTokens: z.number().int().min(64).max(512).default(512),
});
export type TopicProcessingConfig = z.infer<typeof topicProcessingConfigSchema>;
export const topicMinimumTraceCountSchema = z.number().int().min(3);

export const topicRuleConfigSchema = z.object({
  filter: singleFilterList
    .refine((filters) => filters.length <= 100, "Select at most 100 filters.")
    .refine(
      (filters) => !filters.some((item) => item.type === "positionInTrace"),
      "Position-in-trace filters are not supported for Topics selection.",
    ),
});
export const topicTraceSelectionCriteriaSchema = topicRuleConfigSchema
  .extend({
    limit: z.number().int().positive().nullable().default(null),
    sampling: z.enum(["random", "latest"]),
    from: z.coerce.date(),
    to: z.coerce.date(),
    seed: z.string().min(1).max(128),
  })
  .refine(({ from, to }) => from < to, {
    message: "Choose an end time after the start time.",
    path: ["to"],
  })
  .refine(
    ({ from, to }) =>
      to.getTime() - from.getTime() <= TOPICS_MAX_SELECTION_RANGE_MS,
    {
      message: "Select at most 30 days of traces.",
      path: ["from"],
    },
  );
export const topicRuleSettingsSchema = topicRuleConfigSchema.extend({
  sampling: z.number().min(0).max(1).default(1),
});

/** A project runs at most this many continuous Topics rules. */
export const TOPICS_MAX_RULES = 5;
/** Limits saved selections, not the union of matching maps on a trace. */
export const TOPICS_MAX_FACETS_PER_MAP = 8;
/** Name of the map the first Topics setup creates. */
export const DEFAULT_TOPIC_RULE_NAME = "Default";
/** Largest cohort a fit selects; larger fits cannot finish within the fit deadline yet. */
export const TOPICS_SLICE_MAX_TRACES = 20_000;
/** Most summaries of a refit's window that window assignment places; a larger window is cut to a stable subset. */
export const TOPICS_WINDOW_ASSIGNMENT_MAX_TRACES = 1_000_000;
/** Maximum number of trace references returned alongside a map preview's counts. */
export const TOPICS_PREVIEW_MAX_EXAMPLES = 10;
/** Longest map preview window; each preview scans every observation in it. */
export const TOPICS_PREVIEW_MAX_DAYS = 7;
/** An analysis needs this many summarized traces before it can cluster. */
export const TOPICS_ANALYSIS_MIN_TRACES = 100;
/** Fewer than TOPICS_ANALYSIS_MIN_TRACES, down to this, cluster in small-sample mode. */
export const TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES = 10;
/** Seeds an analysis's sample, so its preview counts the traces its run clusters. */
export const TOPICS_ANALYSIS_SAMPLING_SEED = "topics-analysis";

/** Existing larger maps can keep or remove facets, but cannot swap in new ones. */
export function assertTopicMapFacetSelection(
  facetIds: string[],
  savedFacetIds: string[] = [],
) {
  const selected = new Set(facetIds);
  if (!selected.size)
    throw new InvalidRequestError("Turn on at least one facet.");
  if (selected.size <= TOPICS_MAX_FACETS_PER_MAP) return;
  const saved = new Set(savedFacetIds);
  if (facetIds.some((id) => !saved.has(id)))
    throw new InvalidRequestError(
      `Select at most ${TOPICS_MAX_FACETS_PER_MAP} facets per map or snapshot. Larger maps can keep or remove existing facets.`,
    );
}

export const TOPICS_RULE_FILTER_HINT =
  "Topics matches new traces at ingestion, so filters take trace, session, user, tags, metadata, observation and experiment fields with positive operators. Scores, cost, latency and 'is not' filters aren't supported.";
/** Rules use the trace-transcript filter definition ingestion matches them against. */
export function topicRuleFilterError(
  filter: z.infer<typeof singleFilterList>,
): string | null {
  const { issues } = validateEvaluatorFiltersForTarget({
    targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
    filter,
  });
  return issues[0]?.message ?? null;
}

export const organizationTopicsSettingsSchema = z.object({
  models: topicsModelSettingsSchema
    .refine(
      (models) => TOPICS_MODEL_SLOTS.every((slot) => models[slot] !== null),
      "Choose all three organization models.",
    )
    .nullable(),
  maxSamplingRate: z.number().min(0.01).max(1).multipleOf(0.01).nullable(),
});
export type OrganizationTopicsSettings = z.infer<
  typeof organizationTopicsSettingsSchema
>;

/** Most traces a snapshot summarizes before it groups. */
export const TOPICS_SNAPSHOT_SUMMARIZE_MAX_TRACES = 1_000;
export const topicSnapshotSummarizeSchema = z.object({
  limit: z.number().int().min(1).max(TOPICS_SNAPSHOT_SUMMARIZE_MAX_TRACES),
  selection: z.enum(["random", "latest"]),
});
export type TopicSnapshotSummarize = z.infer<
  typeof topicSnapshotSummarizeSchema
>;
/** Saved with a one-off clustering run; the cohort resolves from it at fit time. */
export const topicAnalysisConfigSchema = z.object({
  label: z.string().trim().min(1).max(100),
  filter: topicRuleConfigSchema.shape.filter,
  seed: z.string().min(1).max(128),
  // Traces without summaries to summarize through events-dispatch before grouping.
  summarize: topicSnapshotSummarizeSchema.optional(),
});
export type TopicAnalysisConfig = z.infer<typeof topicAnalysisConfigSchema>;

const topicsSetupFields = topicsModelSettingsSchema.extend({
  traceIdleMs: z
    .number()
    .int()
    .multipleOf(1000, "Use whole seconds for the idle time.")
    .min(60_000, "Wait at least 60 seconds.")
    .max(3_600_000, "Wait at most 3,600 seconds."),
  // The rule whose facets (and filter) this save writes; without it, rule fields create a rule.
  ruleId: topicIdSchema.optional(),
  /** Name of a rule this save creates; ignored when `ruleId` names one. */
  name: z.string().trim().max(100).optional(),
  facets: z
    .array(
      z.object({
        name: z.string(),
        enabled: z.boolean(),
      }),
    )
    .superRefine((facets, ctx) => {
      const expected = DEFAULT_TOPIC_FACETS.map((facet) => facet.name);
      const names = facets.map((facet) => facet.name);
      if (
        names.length !== expected.length ||
        new Set(names).size !== names.length ||
        expected.some((name) => !names.includes(name))
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Include each built-in facet once.",
        });
      }
    })
    .optional(),
  customFacetIds: z.array(topicIdSchema).optional(),
  // Omitted by Configure Topics, so the rule keeps the filter chosen in setup.
  filter: topicRuleConfigSchema.shape.filter
    .superRefine((filter, ctx) => {
      const error = topicRuleFilterError(filter);
      if (error) ctx.addIssue({ code: "custom", message: error });
    })
    .optional(),
});
export const topicsSetupSchema = topicsSetupFields.refine(
  ({ facets, customFacetIds }) =>
    !facets ||
    facets.some((facet) => facet.enabled) ||
    (customFacetIds?.length ?? 0) > 0,
  { message: "Turn on at least one facet.", path: ["facets"] },
);
export type TopicsSetup = z.infer<typeof topicsSetupSchema>;

/**
 * Turns automatic processing of new traces on or off. Sampling applies only to
 * automatic processing and is written to `ruleId`; omit both to keep every
 * rule's stored rate.
 */
export const topicsAutomaticProcessingSchema = z.object({
  enabled: z.boolean(),
  ruleId: topicIdSchema.optional(),
  sampling: z.number().min(0).max(1).optional(),
});

export type TopicRule = z.infer<typeof topicRuleSettingsSchema> & {
  id: string;
  projectId: string;
  name: string;
  facetIds: string[];
  updatedAt: string;
  enabled?: boolean;
  createdAt?: string;
};

export const topicFacetRefSchema = z.object({
  facetId: topicIdSchema,
  version: z.number().int().positive(),
});
export type TopicFacetRef = z.infer<typeof topicFacetRefSchema>;

const executionBase = {
  projectId: topicIdSchema,
  requestId: topicIdSchema,
  facets: z.array(topicFacetRefSchema).min(1),
  embeddingConfig: topicEmbeddingConfigSchema.default(() =>
    topicEmbeddingConfigSchema.parse({}),
  ),
};
export const topicExecutionInputSchema = z
  .object({
    ...executionBase,
    operation: z.literal("update"),
    timeRange: topicTimeRangeSchema,
    exploratory: z.boolean().default(false),
    minimumTraceCount: topicMinimumTraceCountSchema.optional(),
    // One-off clustering of a filtered slice; never serves online assignment.
    analysis: topicAnalysisConfigSchema,
  })
  .strict();
export type TopicExecutionInput = z.infer<typeof topicExecutionInputSchema>;
export type TopicExecutionStatus =
  | "queued"
  | "running"
  | "completed"
  | "completed_with_errors"
  | "failed";
export type TopicFacetOutcome =
  | "pending"
  | "published"
  | "assigned"
  | "awaiting_topics"
  | "insufficient_data"
  | "no_applicable_summaries"
  | "no_topics"
  | "failed";
export const TOPIC_SUMMARY_STATES = [
  "complete",
  "not_applicable",
  "insufficient_input",
  /** Written without a model call: the transcript has nothing for the model. */
  "empty_input",
  /** Written without a model call: the rendered text exceeds the Topics input limit (`LANGFUSE_TOPICS_MAX_INPUT_CHARACTERS`). */
  "input_too_large",
] as const;
export type TopicSummaryState = (typeof TOPIC_SUMMARY_STATES)[number];

/** Execution progress counts collapse summaries written without a model call into `insufficient_input`. */
export function reportedTopicSummaryState(
  state: TopicSummaryState,
): "complete" | "not_applicable" | "insufficient_input" {
  return state === "empty_input" || state === "input_too_large"
    ? "insufficient_input"
    : state;
}

const topicFacetClusteringModeSchema = z.enum(["per_label", "global"]);

const topicLabelValueSchema = z.string().trim().min(1).max(64);

const topicFacetLabelsDefinitionSchema = z.object({
  description: z.string().trim().max(500).optional(),
  options: z
    .array(
      z.object({
        value: topicLabelValueSchema,
        description: z.string().trim().max(500).optional(),
      }),
    )
    .min(2, "Add at least 2 options.")
    .max(20, "Use at most 20 options."),
  shouldAllowMultipleMatches: z.literal(false).default(false),
});

export const topicFacetOutputDefinitionSchema = z
  .object({ labels: topicFacetLabelsDefinitionSchema.optional() })
  .superRefine((value, ctx) => {
    const values = new Set<string>();
    value.labels?.options.forEach(({ value: label }, index) => {
      if (values.has(label.toLowerCase()))
        ctx.addIssue({
          code: "custom",
          message: "Options must be unique.",
          path: ["labels", "options", index, "value"],
        });
      values.add(label.toLowerCase());
    });
  });
export type TopicFacetOutputDefinition = z.infer<
  typeof topicFacetOutputDefinitionSchema
>;

/** The category hues a label can take, by token name, in the order groups take them automatically. */
export const TOPIC_LABEL_COLORS = [
  "violet",
  "blue",
  "amber",
  "pink",
  "green",
  "teal",
] as const;
export const topicLabelColorSchema = z.enum(TOPIC_LABEL_COLORS);
export type TopicLabelColor = z.infer<typeof topicLabelColorSchema>;

/** How maps are built from a facet's summaries and how views show them; unversioned. */
export const topicFacetOutputConfigSchema = z.object({
  clustering: z
    .object({
      mode: topicFacetClusteringModeSchema.default("global"),
    })
    .default({ mode: "global" }),
  display: z
    .object({
      /** Hidden in views until picked. */
      hiddenLabels: z.array(topicLabelValueSchema).default([]),
      /** Picked color per label; labels without one take an automatic color. */
      labelColors: z
        .record(topicLabelValueSchema, topicLabelColorSchema)
        .optional(),
    })
    .default({ hiddenLabels: [] }),
});
export type TopicFacetOutputConfig = z.infer<
  typeof topicFacetOutputConfigSchema
>;
/** A label's picked color; own entries only, so a label named like an object member has none. */
export const topicLabelColor = (
  { labelColors }: TopicFacetOutputConfig["display"],
  label: string,
): TopicLabelColor | undefined =>
  labelColors && Object.hasOwn(labelColors, label)
    ? labelColors[label]
    : undefined;

export const DEFAULT_TOPIC_FACET_OUTPUT_CONFIG =
  topicFacetOutputConfigSchema.parse({});

/** The label values a facet version lets the model pick, in their defined order. */
export function topicFacetLabelValues(
  outputDefinition: TopicFacetOutputDefinition | null | undefined,
): string[] {
  return outputDefinition?.labels?.options.map((option) => option.value) ?? [];
}

/** Returns the primary single-select category label for a summary or topic, if any. */
export function primaryTopicLabel(
  labels: readonly string[] | undefined,
): string | null {
  return labels?.[0] ?? null;
}

/** Strips a redundant leading "<Label>: " prefix when displaying a summary alongside its label badge. */
export function stripLeadingTopicLabel(
  summary: string,
  labels: readonly string[] | undefined,
): string {
  const label = primaryTopicLabel(labels);
  if (!label) return summary;
  const trimmed = summary.trim();
  const prefix = `${label}:`;
  if (trimmed.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase())
    return summary;
  return trimmed.slice(prefix.length).trimStart();
}

export interface TopicFacetVersion {
  projectId: string;
  facetId: string;
  version: number;
  prompt: string;
  outputDefinition?: TopicFacetOutputDefinition | null;
  createdAt: string;
}
export interface TopicFacet {
  id: string;
  projectId: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  versions: TopicFacetVersion[];
  /** Stored output config over the built-in or plain defaults. */
  outputConfig: TopicFacetOutputConfig;
}
export const topicSourceSchema = z.union([
  z.object({
    traceId: z.string().min(1),
    sessionId: z.string().min(1).nullable(),
  }),
  z.object({ traceId: z.null(), sessionId: z.string().min(1) }),
]);

export type TopicSummary = z.infer<typeof topicSourceSchema> & {
  projectId: string;
  facetId: string;
  facetVersion: number;
  /** "snapshot" when a snapshot's execution requested the summary, else "rule". */
  triggerType: "rule" | "snapshot";
  /** Rules of the triggering job that select this facet; empty when only a snapshot requested it. */
  ruleIds: string[];
  /** The snapshot execution that requested the summary; null for rule-triggered rows. */
  executionId: string | null;
  environment: string;
  traceName: string;
  unitStartTime: string;
  state: TopicSummaryState;
  summary: string;
  labels?: string[];
  embedding: number[];
  transcriptId: string;
  transcriptVersion: string;
  /** This row's share of the UTF-8 bytes of the rendered text the summarizer read, split across the call's rows like usage; 0 when none was rendered. */
  transcriptBytes: number;
  summaryModel: string;
  embeddingModel: string;
  providedUsageDetails: Record<string, number>;
  usageDetails: Record<string, number>;
  providedCostDetails: Record<string, number>;
  costDetails: Record<string, number>;
  createdAt: string;
  metadata: Record<string, unknown>;
};

export type TopicAssignment = z.infer<typeof topicSourceSchema> & {
  coordinates: [number, number] | null;
  projectId: string;
  facetId: string;
  facetVersion: number;
  environment: string;
  traceName: string;
  unitStartTime: string;
  summaryProcessedAt: string;
  runId: string | null;
  /** Rule of the map; null for snapshots. */
  ruleId: string | null;
  topicId: string | null;
  topicVersionId: string | null;
  distance: number | null;
  runnerUpDistance: number | null;
  origin: "initial" | "online";
  createdAt: string;
};
export interface TopicDefinition {
  topicVersionId: string;
  projectId: string;
  topicId: string;
  createdByRunId: string;
  /** Naming costs for this version. Absent or empty when no price was available. */
  costDetails?: Record<string, number>;
  createdAt: string;
  labels: string[];
  name: string;
  description: string;
  centroid: number[];
  radius: number;
  representativeSummaries: Pick<
    TopicSummary,
    "facetId" | "facetVersion" | "traceId" | "sessionId"
  >[];
  metadata: Record<string, unknown>;
  /** Stable ID of the parent topic; absent at the top level. */
  parentTopicId?: string;
  /** A parent groups other topics and is never assigned traces; absent for a leaf. */
  type?: "parent";
}

/** Compares finite classifier geometry with a bounded Float64 roundoff tolerance. */
export function sameTopicGeometry(
  left: Pick<TopicDefinition, "centroid" | "radius">,
  right: Pick<TopicDefinition, "centroid" | "radius">,
): boolean {
  const sameNumber = (a: number, b: number) =>
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.abs(a - b) <=
      8 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
  if (
    left.centroid.length === 0 ||
    left.centroid.length !== right.centroid.length ||
    !sameNumber(left.radius, right.radius)
  )
    return false;
  for (let index = 0; index < left.centroid.length; index++) {
    if (!sameNumber(left.centroid[index], right.centroid[index])) return false;
  }
  return true;
}

export interface TopicRun {
  id: string;
  projectId: string;
  facetId: string;
  facetVersion: number;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  config: Record<string, unknown>;
  error: string | null;
  topics: TopicDefinition[];
  /** Rule of a continuous map; null for one-off snapshots and runs written before rules. */
  ruleId?: string | null;
  /** Execution of a one-off snapshot; null for continuous maps. */
  batchActionId?: string | null;
}
export interface TopicFacetProgress {
  facetId: string;
  facetVersion: number;
  outcome: TopicFacetOutcome;
  runId: string | null;
  error: string | null;
  counts: {
    requested: number;
    complete: number;
    nonApplicable: number;
    insufficientInput: number;
    failed: number;
    assigned: number;
    outlier: number;
  };
}
export interface TopicExecution {
  id: string;
  projectId: string;
  input: TopicExecutionInput;
  status: TopicExecutionStatus;
  phase: string;
  createdAt: string;
  updatedAt: string;
  facets: TopicFacetProgress[];
  error: string | null;
}

export * from "./cost-estimate";

/** A project's re-summarize of recent traces after built-in facet updates, as the update notice shows it. */
export type TopicFacetBackfill = {
  id: string;
  status: "selecting" | "summarizing" | "fitting" | "done" | "failed";
  facetIds: string[];
  ruleIds: string[];
  /** Traces dispatched, and how many of them have a result at every new version. */
  total: number;
  done: number;
  /** Epoch milliseconds. */
  startedAt: number;
  deadlineAt: number;
  error: string | null;
};
