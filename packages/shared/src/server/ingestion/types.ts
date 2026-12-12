import isEmpty from "lodash/isEmpty";
import { z } from "zod";

import { isoDateTime, NonEmptyString, jsonSchema } from "../../utils/zod";
import { ModelUsageUnit } from "../../constants";
import { ScoreSourceType, TEXT_SCORE_MAX_LENGTH } from "../../domain/scores";
import { normalizeXaiChatCompletionUsage } from "../../domain/normalizeXaiChatCompletionUsage";

import { applyScoreValidation } from "../../utils/scores";

export const idSchema = z
  .string()
  .min(1)
  .max(800) // AWS S3 allows for 1024 bytes for object keys and we need enough room to construct the entire key/path. https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-keys.html
  .refine((id) => !id.includes("\r"), {
    message: "ID cannot contain carriage return characters",
  });

const ObservationLevel = z.enum(["DEBUG", "DEFAULT", "WARNING", "ERROR"]);

export const Usage = z.object({
  input: z.number().int().nullish(),
  output: z.number().int().nullish(),
  total: z.number().int().nullish(),
  unit: z.enum(ModelUsageUnit).nullish(),
  inputCost: z.number().nullish(),
  outputCost: z.number().nullish(),
  totalCost: z.number().nullish(),
});

const MixedUsage = z.object({
  input: z.number().int().nullish(),
  output: z.number().int().nullish(),
  total: z.number().int().nullish(),
  unit: z.enum(ModelUsageUnit).nullish(),
  promptTokens: z.number().int().nullish(),
  completionTokens: z.number().int().nullish(),
  totalTokens: z.number().int().nullish(),
  inputCost: z.number().nullish(),
  outputCost: z.number().nullish(),
  totalCost: z.number().nullish(),
});

export const stringDateTime = isoDateTime({ offset: true }).nullish();

export const usage = MixedUsage.nullish()
  // transform mixed usage model input to new one
  .transform((v) => {
    if (!v) {
      return null;
    }
    // if we get the openai format, we default to TOKENS unit
    if ("promptTokens" in v || "completionTokens" in v || "totalTokens" in v) {
      return {
        input: v.promptTokens,
        output: v.completionTokens,
        total: v.totalTokens,
        unit: ModelUsageUnit.Tokens,
      };
    }

    // if the object is empty, we return undefined
    if (isEmpty(v)) {
      return undefined;
    }

    return v;
  })
  // ensure output is always of new usage model
  .pipe(Usage.nullish());

const CostDetails = z
  .record(z.string(), z.unknown())
  .nullish()
  .transform((val) => {
    if (!val) return val;

    const result: Record<string, number> = {};

    for (const [key, value] of Object.entries(val)) {
      if (typeof value === "number" && !isNaN(value) && value >= 0) {
        result[key] = value;
      }
    }

    return Object.keys(result).length > 0 ? result : undefined;
  })
  .nullish();

const RawUsageDetails = z.record(z.string(), z.unknown()).transform((val) => {
  if (!val) return;

  const result = extractUsageCounts(val);
  return Object.keys(result).length > 0 ? result : undefined;
});

function extractUsageCounts(val: Record<string, unknown>) {
  const result: Record<string, number> = {};

  for (const [key, value] of Object.entries(val)) {
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
      result[key] = value;
    } else if (typeof value === "string") {
      const parsed = parseInt(value, 10);
      if (!isNaN(parsed) && parsed >= 0) {
        result[key] = parsed;
      }
    }
  }

  splitAnthropicCacheCreation(val.cache_creation, result);

  return result;
}

/**
 * Native Anthropic usage nests cache writes by TTL under `cache_creation`.
 * The 5-minute and 1-hour writes are priced differently, so they are stored
 * as `input_cache_creation_5m` / `input_cache_creation_1h`; the aggregate
 * `cache_creation_input_tokens` keeps only the unattributed remainder so no
 * write is priced twice.
 */
function splitAnthropicCacheCreation(
  cacheCreation: unknown,
  result: Record<string, number>,
) {
  if (typeof cacheCreation !== "object" || cacheCreation === null) return;

  const split = cacheCreation as Record<string, unknown>;
  const isCount = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0;
  const fiveMinute = split["ephemeral_5m_input_tokens"];
  const oneHour = split["ephemeral_1h_input_tokens"];
  if (!isCount(fiveMinute) && !isCount(oneHour)) return;

  let attributed = 0;
  if (isCount(fiveMinute)) {
    result["input_cache_creation_5m"] = fiveMinute;
    attributed += fiveMinute;
  }
  if (isCount(oneHour)) {
    result["input_cache_creation_1h"] = oneHour;
    attributed += oneHour;
  }

  const remainder = (result["cache_creation_input_tokens"] ?? 0) - attributed;
  if (remainder > 0) {
    result["cache_creation_input_tokens"] = remainder;
  } else {
    delete result["cache_creation_input_tokens"];
  }
}

/**
 * OpenAI nests cache writes by TTL under `cache_write_tokens_details`.
 * Store the 30-minute and 12-hour writes as `input_cache_write_30m_tokens` /
 * `input_cache_write_12h_tokens`; the aggregate `input_cache_write_tokens`
 * keeps only the unattributed remainder so no write is counted or priced twice.
 */
function splitOpenAICacheWriteDetails(
  details: unknown,
  result: Record<string, number> & { input: number },
) {
  if (typeof details !== "object" || details === null) return;

  const split = details as Record<string, unknown>;
  const isCount = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0;

  const ttl30m = split["ttl_30m_tokens"];
  const ttl12h = split["ttl_12h_tokens"];
  if (!isCount(ttl30m) && !isCount(ttl12h)) return;

  let attributed = 0;
  if (isCount(ttl30m)) {
    result["input_cache_write_30m_tokens"] = ttl30m;
    attributed += ttl30m;
  }
  if (isCount(ttl12h)) {
    result["input_cache_write_12h_tokens"] = ttl12h;
    attributed += ttl12h;
  }

  if (result["input_cache_write_tokens"] === undefined && attributed > 0) {
    result.input = Math.max(result.input - attributed, 0);
  }

  const remainder = (result["input_cache_write_tokens"] ?? 0) - attributed;
  if (remainder > 0) {
    result["input_cache_write_tokens"] = remainder;
  } else {
    delete result["input_cache_write_tokens"];
  }
}

const OpenAITokenDetailsSchema = z
  .record(
    z.string(),
    z
      .union([
        z.number().int().nonnegative(),
        z.record(z.string(), z.number().int().nonnegative().nullish()),
      ])
      .nullish(),
  )
  .nullish();

// The OpenAI schemas accept unknown top-level keys: OpenAI-compatible providers
// add fields such as `cost`, and rejecting those would route the payload to
// `RawUsageDetails` and lose the normalization. Unknown keys are kept under the
// same rules as `RawUsageDetails`; normalized keys take precedence.
const OpenAICompletionUsageSchema = z
  .object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
    prompt_tokens_details: OpenAITokenDetailsSchema,
    completion_tokens_details: OpenAITokenDetailsSchema,
  })
  .loose()
  .transform((v) => {
    if (!v) return;

    const {
      prompt_tokens,
      completion_tokens,
      total_tokens,
      prompt_tokens_details,
      completion_tokens_details,
      ...unknownFields
    } = v;
    const result: z.infer<typeof RawUsageDetails> & {
      input: number;
      output: number;
      total: number;
    } = {
      ...extractUsageCounts(unknownFields),
      input: prompt_tokens,
      output: completion_tokens,
      total: total_tokens,
    };

    if (prompt_tokens_details) {
      for (const [key, value] of Object.entries(prompt_tokens_details)) {
        if (typeof value === "number") {
          result[`input_${key}`] = value;
          result.input = Math.max(result.input - value, 0);
        }
      }
      splitOpenAICacheWriteDetails(
        prompt_tokens_details.cache_write_tokens_details,
        result,
      );
    }

    if (completion_tokens_details) {
      for (const [key, value] of Object.entries(completion_tokens_details)) {
        if (typeof value === "number") {
          result[`output_${key}`] = value;
          result.output = Math.max(result.output - value, 0);
        }
      }
    }

    return result;
  });

// The new OpenAI Response API uses a new Usage schema that departs from the Completion API Usage schema
const OpenAIResponseUsageSchema = z
  .object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
    input_tokens_details: OpenAITokenDetailsSchema,
    output_tokens_details: OpenAITokenDetailsSchema,
  })
  .loose()
  .transform((v) => {
    if (!v) return;

    const {
      input_tokens,
      output_tokens,
      total_tokens,
      input_tokens_details,
      output_tokens_details,
      ...unknownFields
    } = v;
    const result: z.infer<typeof RawUsageDetails> & {
      input: number;
      output: number;
      total: number;
    } = {
      ...extractUsageCounts(unknownFields),
      input: input_tokens,
      output: output_tokens,
      total: total_tokens,
    };

    if (input_tokens_details) {
      for (const [key, value] of Object.entries(input_tokens_details)) {
        if (typeof value === "number") {
          result[`input_${key}`] = value;
          result.input = Math.max(result.input - value, 0);
        }
      }
      splitOpenAICacheWriteDetails(
        input_tokens_details.cache_write_tokens_details,
        result,
      );
    }

    if (output_tokens_details) {
      for (const [key, value] of Object.entries(output_tokens_details)) {
        if (typeof value === "number") {
          result[`output_${key}`] = value;
          result.output = Math.max(result.output - value, 0);
        }
      }
    }

    return result;
  });

export const UsageDetails = z
  .union([
    OpenAICompletionUsageSchema,
    OpenAIResponseUsageSchema,
    RawUsageDetails,
  ])
  .nullish();

// xAI's usage can only be told apart by the observation's model, which the
// field-level `UsageDetails` schema does not see.
function normalizeXaiObservationUsage(body: unknown) {
  if (typeof body !== "object" || body === null || !("usageDetails" in body)) {
    return body;
  }
  const observation = body as { model?: unknown; usageDetails: unknown };
  const usageDetails = normalizeXaiChatCompletionUsage(
    observation.model,
    observation.usageDetails,
  );
  return usageDetails === observation.usageDetails
    ? body
    : { ...observation, usageDetails };
}

/** Default environment name used when no environment is specified. */
export const DEFAULT_TRACE_ENVIRONMENT = "default" as const;

const PublicEnvironmentName = z
  .string()
  .toLowerCase()
  .transform((val) => {
    // Strip all leading "langfuse" prefixes (with optional separator). The
    // repeated strip keeps normalization idempotent — values now pass through
    // this schema twice on the OTel path (extractEnvironment, then the
    // ingestion event parse) — and closes the reserved-namespace bypass where
    // "langfuselangfuse-x" survived a single-pass strip as "langfuse-x".
    const stripped = val.replace(/^(?:langfuse[-_]?)+/, "");
    // Truncate to 40 chars, validate allowed chars
    const truncated = stripped.slice(0, 40);
    if (!truncated || !/^[a-z0-9-_]+$/.test(truncated)) {
      return DEFAULT_TRACE_ENVIRONMENT;
    }
    return truncated;
  })
  .catch(DEFAULT_TRACE_ENVIRONMENT)
  .default(DEFAULT_TRACE_ENVIRONMENT);

const InternalEnvironmentName = z
  .string()
  .transform((val) => {
    const truncated = val.slice(0, 40);
    if (!truncated || !/^[a-z0-9-_]+$/.test(truncated)) {
      return DEFAULT_TRACE_ENVIRONMENT;
    }
    return truncated;
  })
  .catch(DEFAULT_TRACE_ENVIRONMENT)
  .default(DEFAULT_TRACE_ENVIRONMENT);

/** @deprecated Use PublicEnvironmentName or InternalEnvironmentName instead */
export const EnvironmentName = PublicEnvironmentName;

/**
 * Normalizes an environment value outside of a full ingestion event parse,
 * e.g. for the direct OTel events_full write path. Applies the same rules as
 * the ingestion event schemas: public values are lowercased and lose the
 * reserved "langfuse" prefix; internal values keep it so internal traces stay
 * in the "langfuse-*" namespace (see createIngestionEventSchema).
 */
export const normalizeEnvironment = (
  value: unknown,
  opts?: { isLangfuseInternal?: boolean },
): string =>
  (opts?.isLangfuseInternal
    ? InternalEnvironmentName
    : PublicEnvironmentName
  ).parse(value);

export const eventTypes = {
  TRACE_CREATE: "trace-create",
  SCORE_CREATE: "score-create",
  EVENT_CREATE: "event-create",
  SPAN_CREATE: "span-create",
  SPAN_UPDATE: "span-update",
  GENERATION_CREATE: "generation-create",
  GENERATION_UPDATE: "generation-update",
  AGENT_CREATE: "agent-create",
  TOOL_CREATE: "tool-create",
  CHAIN_CREATE: "chain-create",
  RETRIEVER_CREATE: "retriever-create",
  EVALUATOR_CREATE: "evaluator-create",
  EMBEDDING_CREATE: "embedding-create",
  GUARDRAIL_CREATE: "guardrail-create",
  SDK_LOG: "sdk-log",
  DATASET_RUN_ITEM_CREATE: "dataset-run-item-create",
  // LEGACY, only required for backwards compatibility
  OBSERVATION_CREATE: "observation-create",
  OBSERVATION_UPDATE: "observation-update",
} as const;

// LEGACY, only required for backwards compatibility
export const LegacySpanPostSchema = z.object({
  id: idSchema.nullish(),
  traceId: idSchema.nullish(),
  name: z.string().nullish(),
  startTime: stringDateTime,
  endTime: stringDateTime,
  metadata: jsonSchema.nullish(),
  input: jsonSchema.nullish(),
  output: jsonSchema.nullish(),
  parentObservationId: z.string().nullish(),
  level: ObservationLevel.nullish(),
  statusMessage: z.string().nullish(),
  version: z.string().nullish(),
});

export const LegacySpanPatchSchema = z.object({
  spanId: idSchema,
  traceId: idSchema.nullish(),
  name: z.string().nullish(),
  startTime: stringDateTime,
  endTime: stringDateTime,
  metadata: jsonSchema.nullish(),
  input: jsonSchema.nullish(),
  output: jsonSchema.nullish(),
  level: ObservationLevel.nullish(),
  statusMessage: z.string().nullish(),
  version: z.string().nullish(),
});

export const LegacyGenerationsCreateSchema = z.object({
  id: idSchema.nullish(),
  traceId: idSchema.nullish(),
  name: z.string().nullish(),
  startTime: stringDateTime,
  endTime: stringDateTime,
  completionStartTime: stringDateTime,
  model: z.string().nullish(),
  modelParameters: z
    .record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean()]).nullish(),
    )
    .nullish(),
  prompt: jsonSchema.nullish(),
  completion: jsonSchema.nullish(),
  usage: usage,
  metadata: jsonSchema.nullish(),
  parentObservationId: z.string().nullish(),
  level: ObservationLevel.nullish(),
  statusMessage: z.string().nullish(),
  version: z.string().nullish(),
});

export const LegacyGenerationPatchSchema = z.object({
  generationId: idSchema,
  traceId: idSchema.nullish(),
  name: z.string().nullish(),
  startTime: stringDateTime,
  endTime: stringDateTime,
  completionStartTime: stringDateTime,
  model: z.string().nullish(),
  modelParameters: z
    .record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean()]).nullish(),
    )
    .nullish(),
  prompt: jsonSchema.nullish(),
  completion: jsonSchema.nullish(),
  usage: usage,
  metadata: jsonSchema.nullish(),
  level: ObservationLevel.nullish(),
  statusMessage: z.string().nullish(),
  version: z.string().nullish(),
});

export const LegacyObservationBody = z.preprocess(
  normalizeXaiObservationUsage,
  z.object({
    id: idSchema.nullish(),
    traceId: idSchema.nullish(),
    type: z.enum(["GENERATION", "SPAN", "EVENT"]),
    name: z.string().nullish(),
    startTime: stringDateTime,
    endTime: stringDateTime,
    completionStartTime: stringDateTime,
    model: z.string().nullish(),
    modelParameters: z
      .record(
        z.string(),
        z.union([z.string(), z.number(), z.boolean()]).nullish(),
      )
      .nullish(),
    input: jsonSchema.nullish(),
    output: jsonSchema.nullish(),
    usage: usage,
    usageDetails: UsageDetails,
    costDetails: CostDetails,
    metadata: jsonSchema.nullish(),
    parentObservationId: z.string().nullish(),
    level: ObservationLevel.nullish(),
    statusMessage: z.string().nullish(),
    version: z.string().nullish(),
  }),
);

export const SdkLogEvent = z.object({
  log: jsonSchema,
  id: z.string().nullish(), // Not used, but makes downstream processing easier.
});

// Using z.any instead of jsonSchema for input/output as we saw huge CPU overhead for large numeric arrays.
// With this setup parsing should be more lightweight and doesn't block other requests.
// As we allow plain values, arrays, and objects the JSON parse via bodyParser should suffice.

// Values outside the supported shapes (e.g. a structured-output
// `response_format`) are stored as JSON strings instead of rejecting the whole
// generation. OTel ingestion applies the same rule before reaching this schema.
const ModelParameters = z
  .record(
    z.string(),
    z
      .union([
        z.string(),
        z.number(),
        z.boolean(),
        z.array(z.string()),
        z.record(z.string(), z.string()),
        z.unknown().transform((value) => JSON.stringify(value)),
      ])
      .nullish(),
  )
  .nullish();

// Complete schema factory - single source of truth for ALL schemas
const createAllIngestionSchemas = ({
  isPublic = true,
}: {
  isPublic: boolean;
}) => {
  const environmentSchema = isPublic
    ? PublicEnvironmentName
    : InternalEnvironmentName;

  // Base schemas with environment
  const TraceBody = z.object({
    id: idSchema.nullish(),
    timestamp: stringDateTime,
    name: z.string().max(1000).nullish(),
    externalId: z.string().nullish(),
    input: z.any().nullish(),
    output: z.any().nullish(),
    sessionId: z.string().nullish(),
    userId: z.string().nullish(),
    environment: environmentSchema,
    metadata: jsonSchema.nullish(),
    release: z.string().nullish(),
    version: z.string().nullish(),
    public: z.boolean().nullish(),
    tags: z.array(z.string()).nullish(),
  });

  const OptionalObservationBody = z.object({
    traceId: idSchema.nullish(),
    environment: environmentSchema,
    name: z.string().nullish(),
    startTime: stringDateTime,
    metadata: jsonSchema.nullish(),
    input: z.any().nullish(),
    output: z.any().nullish(),
    level: ObservationLevel.nullish(),
    statusMessage: z.string().nullish(),
    parentObservationId: z.string().nullish(),
    version: z.string().nullish(),
  });

  // Derivative schemas
  const CreateEventEvent = OptionalObservationBody.extend({
    id: idSchema,
  });

  const UpdateEventEvent = OptionalObservationBody.extend({
    id: idSchema,
  });

  const CreateSpanBody = CreateEventEvent.extend({
    endTime: stringDateTime,
  });

  const UpdateSpanBody = UpdateEventEvent.extend({
    endTime: stringDateTime,
  });

  const CreateGenerationBody = z
    .preprocess(
      normalizeXaiObservationUsage,
      CreateSpanBody.extend({
        completionStartTime: stringDateTime,
        model: z.string().nullish(),
        modelParameters: ModelParameters,
        usage: usage,
        usageDetails: UsageDetails,
        costDetails: CostDetails,
        promptName: z.string().nullish(),
        promptVersion: z.number().int().nullish(),
      }),
    )
    .refine((value) => {
      // ensure that either promptName and promptVersion are set, or none
      if (!value.promptName && !value.promptVersion) return true;
      if (value.promptName && value.promptVersion) return true;
      return false;
    });

  const UpdateGenerationBody = z
    .preprocess(
      normalizeXaiObservationUsage,
      UpdateSpanBody.extend({
        completionStartTime: stringDateTime,
        model: z.string().nullish(),
        modelParameters: ModelParameters,
        usage: usage,
        usageDetails: UsageDetails,
        costDetails: CostDetails,
        promptName: z.string().nullish(),
        promptVersion: z.number().int().nullish(),
      }),
    )
    .refine((value) => {
      // ensure that either promptName and promptVersion are set, or none
      if (!value.promptName && !value.promptVersion) return true;
      if (value.promptName && value.promptVersion) return true;
      return false;
    });

  const BaseScoreBody = z.object({
    id: idSchema.nullish(),
    name: NonEmptyString,
    traceId: z.string().nullish(),
    sessionId: z.string().nullish(),
    datasetRunId: z.string().nullish(),
    environment: environmentSchema,
    observationId: z.string().nullish(),
    comment: z.string().nullish(),
    metadata: jsonSchema.nullish(),
    source: z
      .enum(["API", "EVAL", "ANNOTATION"])
      .default("API" as ScoreSourceType),
    executionTraceId: z.string().nullish(),
    queueId: z.string().nullish(),
  });

  const ScoreBody = applyScoreValidation(
    z.discriminatedUnion("dataType", [
      BaseScoreBody.extend(
        z.object({
          value: z.number(),
          dataType: z.literal("NUMERIC"),
          configId: z.string().nullish(),
        }).shape,
      ),
      BaseScoreBody.extend(
        z.object({
          value: z.string(),
          dataType: z.literal("CATEGORICAL"),
          configId: z.string().nullish(),
        }).shape,
      ),
      BaseScoreBody.extend(
        z.object({
          value: z.number().refine((value) => value === 0 || value === 1, {
            message:
              "Value must be a number equal to either 0 or 1 for data type BOOLEAN",
          }),
          dataType: z.literal("BOOLEAN"),
          configId: z.string().nullish(),
        }).shape,
      ),
      BaseScoreBody.extend(
        z.object({
          value: z.string(),
          dataType: z.literal("CORRECTION"),
          configId: z.undefined().nullish(), // Cannot have config
        }).shape,
      ),
      BaseScoreBody.extend(
        z.object({
          value: z.string().min(1).max(TEXT_SCORE_MAX_LENGTH),
          dataType: z.literal("TEXT"),
          configId: z.string().nullish(),
        }).shape,
      ),
      BaseScoreBody.extend(
        z.object({
          value: z.union([z.string(), z.number()]),
          dataType: z.undefined().optional(),
          configId: z.string().nullish(),
        }).shape,
      ),
    ]),
  );

  const DatasetRunItemBody = z.object({
    // Core identifiers
    id: idSchema.nullish(),
    traceId: z.string(),
    observationId: z.string().nullish(),
    error: z.string().nullish(),
    // Metadata (optional)
    createdAt: stringDateTime.nullish(),
    // Dataset identification
    datasetId: z.string(),
    // Run identification
    runId: z.string(),
    // Dataset item identification
    datasetItemId: z.string(),
    // Dataset version: User-provided timestamp for temporal queries (can be any version)
    datasetVersion: stringDateTime.optional(),
  });

  // Event schemas
  const base = z.object({
    id: idSchema,
    timestamp: isoDateTime({ offset: true }),
    metadata: jsonSchema.nullish(),
  });

  const traceEvent = base.extend({
    type: z.literal(eventTypes.TRACE_CREATE),
    body: TraceBody,
  });

  const eventCreateEvent = base.extend({
    type: z.literal(eventTypes.EVENT_CREATE),
    body: CreateEventEvent,
  });

  const spanCreateEvent = base.extend({
    type: z.literal(eventTypes.SPAN_CREATE),
    body: CreateSpanBody,
  });

  const spanUpdateEvent = base.extend({
    type: z.literal(eventTypes.SPAN_UPDATE),
    body: UpdateSpanBody,
  });

  const generationCreateEvent = base.extend({
    type: z.literal(eventTypes.GENERATION_CREATE),
    body: CreateGenerationBody,
  });

  const generationUpdateEvent = base.extend({
    type: z.literal(eventTypes.GENERATION_UPDATE),
    body: UpdateGenerationBody,
  });

  const agentCreateEvent = base.extend({
    type: z.literal(eventTypes.AGENT_CREATE),
    body: CreateGenerationBody,
  });

  const toolCreateEvent = base.extend({
    type: z.literal(eventTypes.TOOL_CREATE),
    body: CreateGenerationBody,
  });

  const chainCreateEvent = base.extend({
    type: z.literal(eventTypes.CHAIN_CREATE),
    body: CreateGenerationBody,
  });

  const retrieverCreateEvent = base.extend({
    type: z.literal(eventTypes.RETRIEVER_CREATE),
    body: CreateGenerationBody,
  });

  const evaluatorCreateEvent = base.extend({
    type: z.literal(eventTypes.EVALUATOR_CREATE),
    body: CreateGenerationBody,
  });

  const embeddingCreateEvent = base.extend({
    type: z.literal(eventTypes.EMBEDDING_CREATE),
    body: CreateGenerationBody,
  });

  const guardrailCreateEvent = base.extend({
    type: z.literal(eventTypes.GUARDRAIL_CREATE),
    body: CreateGenerationBody,
  });

  const scoreEvent = base.extend({
    type: z.literal(eventTypes.SCORE_CREATE),
    body: ScoreBody,
  });

  const baseDatasetRunItemCreateEvent = base.extend({
    type: z.literal(eventTypes.DATASET_RUN_ITEM_CREATE),
    body: DatasetRunItemBody,
  });

  const datasetRunItemCreateEvent = isPublic
    ? baseDatasetRunItemCreateEvent.refine(() => false, {
        message: "Dataset run item creation is only allowed for internal usage",
      })
    : baseDatasetRunItemCreateEvent;

  const sdkLogEvent = base.extend({
    type: z.literal(eventTypes.SDK_LOG),
    body: SdkLogEvent,
  });

  const legacyObservationCreateEvent = base.extend({
    type: z.literal(eventTypes.OBSERVATION_CREATE),
    body: LegacyObservationBody,
  });

  const legacyObservationUpdateEvent = base.extend({
    type: z.literal(eventTypes.OBSERVATION_UPDATE),
    body: LegacyObservationBody,
  });

  const ingestionEvent = z.discriminatedUnion("type", [
    traceEvent,
    scoreEvent,
    eventCreateEvent,
    spanCreateEvent,
    spanUpdateEvent,
    generationCreateEvent,
    generationUpdateEvent,
    agentCreateEvent,
    toolCreateEvent,
    chainCreateEvent,
    retrieverCreateEvent,
    evaluatorCreateEvent,
    embeddingCreateEvent,
    guardrailCreateEvent,
    sdkLogEvent,
    datasetRunItemCreateEvent,
    // LEGACY, only required for backwards compatibility
    legacyObservationCreateEvent,
    legacyObservationUpdateEvent,
  ]);

  return {
    // Body schemas
    TraceBody,
    OptionalObservationBody,
    CreateEventEvent,
    UpdateEventEvent,
    CreateSpanBody,
    UpdateSpanBody,
    CreateGenerationBody,
    UpdateGenerationBody,
    BaseScoreBody,
    ScoreBody,
    // Event schemas
    traceEvent,
    eventCreateEvent,
    spanCreateEvent,
    spanUpdateEvent,
    generationCreateEvent,
    generationUpdateEvent,
    agentCreateEvent,
    toolCreateEvent,
    chainCreateEvent,
    retrieverCreateEvent,
    evaluatorCreateEvent,
    embeddingCreateEvent,
    guardrailCreateEvent,
    scoreEvent,
    datasetRunItemCreateEvent,
    sdkLogEvent,
    legacyObservationCreateEvent,
    legacyObservationUpdateEvent,
    // Complete schema
    ingestionEvent,
  };
};

// Create both public and internal schema instances
const publicSchemas = createAllIngestionSchemas({ isPublic: true });
const internalSchemas = createAllIngestionSchemas({ isPublic: false });

// Export individual schemas for backwards compatibility
export const TraceBody = publicSchemas.TraceBody;
export const OptionalObservationBody = publicSchemas.OptionalObservationBody;
export const CreateEventEvent = publicSchemas.CreateEventEvent;
export const UpdateEventEvent = publicSchemas.UpdateEventEvent;
export const CreateSpanBody = publicSchemas.CreateSpanBody;
export const UpdateSpanBody = publicSchemas.UpdateSpanBody;
export const CreateGenerationBody = publicSchemas.CreateGenerationBody;
export const UpdateGenerationBody = publicSchemas.UpdateGenerationBody;
export const BaseScoreBody = publicSchemas.BaseScoreBody;

/**
 * ScoreBody exactly mirrors `PostScoresBody` in the public API. Please refer there for source of truth.
 */
export const ScoreBody = publicSchemas.ScoreBody;

// Export individual event schemas for backwards compatibility
export const traceEvent = publicSchemas.traceEvent;
export const eventCreateEvent = publicSchemas.eventCreateEvent;
export const spanCreateEvent = publicSchemas.spanCreateEvent;
export const spanUpdateEvent = publicSchemas.spanUpdateEvent;
export const generationCreateEvent = publicSchemas.generationCreateEvent;
export const generationUpdateEvent = publicSchemas.generationUpdateEvent;
export const agentCreateEvent = publicSchemas.agentCreateEvent;
export const toolCreateEvent = publicSchemas.toolCreateEvent;
export const chainCreateEvent = publicSchemas.chainCreateEvent;
export const retrieverCreateEvent = publicSchemas.retrieverCreateEvent;
export const evaluatorCreateEvent = publicSchemas.evaluatorCreateEvent;
export const embeddingCreateEvent = publicSchemas.embeddingCreateEvent;
export const guardrailCreateEvent = publicSchemas.guardrailCreateEvent;
export const scoreEvent = publicSchemas.scoreEvent;
export const sdkLogEvent = publicSchemas.sdkLogEvent;
export const datasetRunItemCreateEvent =
  publicSchemas.datasetRunItemCreateEvent;
export const legacyObservationCreateEvent =
  publicSchemas.legacyObservationCreateEvent;
export const legacyObservationUpdateEvent =
  publicSchemas.legacyObservationUpdateEvent;

/** @deprecated Use createIngestionEventSchema() instead */
export const ingestionEvent = publicSchemas.ingestionEvent;

/**
 * Type definitions for both schema variants (public and internal).
 * These types are equivalent to the return types of createIngestionEventSchema() and all exported schemas,
 * since the factory patterns only differ in environment validation rules, not in the actual TypeScript types.
 * The environment field remains `string` in all cases - only the validation logic differs.
 */
// eslint-disable-next-line @typescript-eslint/no-deprecated -- Internal backwards-compatible ingestion schema alias.
export type IngestionEventType = z.infer<typeof ingestionEvent>;
export type TraceEventType = z.infer<typeof traceEvent>;
export type ScoreEventType = z.infer<typeof scoreEvent>;
export type DatasetRunItemEventType = z.infer<typeof datasetRunItemCreateEvent>;

/**
 * Creates an ingestion event schema with appropriate environment validation.
 * @param isLangfuseInternal - Whether the events are being ingested by Langfuse internally (e.g. traces created for prompt experiments).
 * @returns The ingestion event schema.
 */
export const createIngestionEventSchema = (isLangfuseInternal = false) => {
  return isLangfuseInternal
    ? internalSchemas.ingestionEvent
    : publicSchemas.ingestionEvent;
};

export type ObservationEvent =
  | z.infer<typeof legacyObservationCreateEvent>
  | z.infer<typeof legacyObservationUpdateEvent>
  | z.infer<typeof eventCreateEvent>
  | z.infer<typeof spanCreateEvent>
  | z.infer<typeof spanUpdateEvent>
  | z.infer<typeof generationCreateEvent>
  | z.infer<typeof generationUpdateEvent>
  | z.infer<typeof agentCreateEvent>
  | z.infer<typeof toolCreateEvent>
  | z.infer<typeof chainCreateEvent>
  | z.infer<typeof retrieverCreateEvent>
  | z.infer<typeof evaluatorCreateEvent>
  | z.infer<typeof embeddingCreateEvent>
  | z.infer<typeof guardrailCreateEvent>;
