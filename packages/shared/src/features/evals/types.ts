import {
  type EvalTemplateSourceCodeLanguage,
  type EvalTemplateType,
  type EvalTemplate,
} from "@prisma/client";
import z from "zod";

/**
 * Client-safe mirrors of the Prisma enums. The barrel only reaches the Prisma
 * values through `export * from "@prisma/client"`, which bundlers that resolve
 * this package from source (Vite/Storybook) cannot turn into named ESM exports,
 * so browser code must use these instead of importing the Prisma values. The
 * `satisfies` keeps them exhaustive: a new schema member fails the build here.
 */
export const EvalTemplateTypeEnum = {
  LLM_AS_JUDGE: "LLM_AS_JUDGE",
  CODE: "CODE",
  DECISION_MODEL: "DECISION_MODEL",
  FACET: "FACET",
} as const satisfies Record<EvalTemplateType, EvalTemplateType>;

export const EvalTemplateSourceCodeLanguageEnum = {
  PYTHON: "PYTHON",
  TYPESCRIPT: "TYPESCRIPT",
} as const satisfies Record<
  EvalTemplateSourceCodeLanguage,
  EvalTemplateSourceCodeLanguage
>;

export const EvaluatorPromptMessageRoleSchema = z.enum([
  "system",
  "user",
  "assistant",
]);

export const EvaluatorPromptMessageSchema = z
  .object({
    role: EvaluatorPromptMessageRoleSchema,
    content: z.string().refine((content) => content.trim().length > 0, {
      message: "Prompt messages cannot be empty",
    }),
  })
  .strict();
export type EvaluatorPromptMessage = z.infer<
  typeof EvaluatorPromptMessageSchema
>;

export const EvaluatorPromptMessagesSchema = z
  .array(EvaluatorPromptMessageSchema)
  .min(1)
  .refine(
    (messages) =>
      !messages.some(
        (message, index) => index > 0 && message.role === "system",
      ),
    {
      message: "System messages are only allowed as the first prompt message",
    },
  );
export type EvaluatorPromptMessages = z.infer<
  typeof EvaluatorPromptMessagesSchema
>;

/** Compatibility alias for messages persisted with the legacy prompt. */
export type PersistedEvaluatorPromptMessages = EvaluatorPromptMessages;

const LEGACY_EMPTY_PROMPT_PLACEHOLDER = "No prompt provided";

export function getEvaluatorPromptMessages(params: {
  prompt: string | null;
  promptMessages?: unknown;
}): PersistedEvaluatorPromptMessages {
  const parsed = EvaluatorPromptMessagesSchema.safeParse(params.promptMessages);
  if (parsed.success) return parsed.data;

  // Historical evaluator rows may contain blank prompts that do not satisfy
  // the current message schema. Keep those rows readable with valid content.
  const legacyPrompt = params.prompt?.trim()
    ? params.prompt
    : LEGACY_EMPTY_PROMPT_PLACEHOLDER;
  return [{ role: "user", content: legacyPrompt }];
}

export type EvalTemplateLlmAsAJudge = EvalTemplate & {
  type: typeof EvalTemplateType.LLM_AS_JUDGE;
  /** Present when an evaluator-v2 version is adapted to the legacy runtime. */
  promptMessages?: unknown;
  prompt: string;
  outputDefinition: NonNullable<EvalTemplate["outputDefinition"]>;
  sourceCode: null;
  sourceCodeLanguage: null;
};

export type EvalTemplateCodeBased = EvalTemplate & {
  type: typeof EvalTemplateType.CODE;
  prompt: null;
  outputDefinition: null;
  sourceCode: string;
  sourceCodeLanguage: EvalTemplateSourceCodeLanguage;
};

export type EvalTemplateDecisionModel = EvalTemplate & {
  type: typeof EvalTemplateType.DECISION_MODEL;
  prompt: null;
  outputDefinition: null;
  sourceCode: null;
  sourceCodeLanguage: null;
  questions: unknown;
};

export type EvalTemplateWithType =
  | EvalTemplateLlmAsAJudge
  | EvalTemplateCodeBased
  | EvalTemplateDecisionModel;

export const EvalTargetObject = {
  TRACE: "trace",
  DATASET: "dataset",
  EVENT: "event",
  EXPERIMENT: "experiment",
  TRACE_TRANSCRIPT: "trace_transcript",
  SESSION_TRANSCRIPT: "session_transcript",
} as const;

/** The only column transcript evaluators can map variables to. */
export const TRANSCRIPT_EVAL_VARIABLE_COLUMN_ID = "threads";

export type EvalTargetObject =
  (typeof EvalTargetObject)[keyof typeof EvalTargetObject];

export const TRANSCRIPT_TARGET_OBJECTS = [
  EvalTargetObject.TRACE_TRANSCRIPT,
  EvalTargetObject.SESSION_TRANSCRIPT,
] as const;

export function isTranscriptTargetObject(
  targetObject: string,
): targetObject is (typeof TRANSCRIPT_TARGET_OBJECTS)[number] {
  return (TRANSCRIPT_TARGET_OBJECTS as readonly string[]).includes(
    targetObject,
  );
}

/** Targets of the deprecated trace- and dataset-run-level evaluators. */
export const LegacyEvalTargetObjectSchema = z.enum([
  EvalTargetObject.TRACE,
  EvalTargetObject.DATASET,
]);
export type LegacyEvalTargetObject = z.infer<
  typeof LegacyEvalTargetObjectSchema
>;

/**
 * Targets of observation-level evaluators. An experiment target evaluates the
 * root observation of each experiment item.
 */
export const ObservationEvalTargetObjectSchema = z.enum([
  EvalTargetObject.EVENT,
  EvalTargetObject.EXPERIMENT,
]);
export type ObservationEvalTargetObject = z.infer<
  typeof ObservationEvalTargetObjectSchema
>;

// Batch action source tables that support evaluation
export const BatchEvalSourceTable = {
  EVENTS: "events",
  EXPERIMENT_ITEMS: "experiment-items",
  EXPERIMENTS: "experiments",
} as const;

export type BatchEvalSourceTable =
  (typeof BatchEvalSourceTable)[keyof typeof BatchEvalSourceTable];

export const BatchEvalSourceTableSchema = z.enum([
  BatchEvalSourceTable.EVENTS,
  BatchEvalSourceTable.EXPERIMENT_ITEMS,
  BatchEvalSourceTable.EXPERIMENTS,
]);

/**
 * Maps a batch evaluation source table to its corresponding eval target object.
 * - "events" → EvalTargetObject.EVENT (observation-scoped evaluators)
 * - "experiment-items" / "experiments" → EvalTargetObject.EXPERIMENT (experiment-scoped evaluators)
 */
export function getEvalTargetObjectFromSourceTable(
  sourceTable: BatchEvalSourceTable,
): EvalTargetObject {
  return sourceTable === BatchEvalSourceTable.EVENTS
    ? EvalTargetObject.EVENT
    : EvalTargetObject.EXPERIMENT;
}

export const langfuseObjects = [
  "trace",
  "span",
  "generation",
  "event",
  "agent",
  "tool",
  "chain",
  "retriever",
  "evaluator",
  "embedding",
  "guardrail",
  "dataset_item",
] as const;

const langfuseObject = z.enum(langfuseObjects);
export type LangfuseEvaluationObject = z.infer<typeof langfuseObject>;

// variable mapping stored in the db for eval templates
export const variableMapping = z
  .object({
    templateVariable: z.string(), // variable name in the template
    // name of the observation to extract the variable from
    // not required for trace or dataset_item, as we only have one of each.
    objectName: z.string().nullish(),
    langfuseObject: langfuseObject,
    selectedColumnId: z.string(),
    jsonSelector: z.string().nullish(),
  })
  .refine(
    (value) =>
      value.langfuseObject === "trace" ||
      value.langfuseObject === "dataset_item" ||
      value.objectName !== null,
    {
      message:
        "objectName is required for observation objects (generation, span, score)",
    },
  );

export const variableMappingList = z.array(variableMapping);

// WIP version for forms - langfuseObject optional to support both:
// - Trace/Dataset evals: Include langfuseObject and objectName to specify which observation
// - Event/Experiment evals: Omit them since the observation is already selected
export const wipVariableMapping = z.object({
  templateVariable: z.string(),
  objectName: z.string().nullish(),
  langfuseObject: langfuseObject.optional(),
  selectedColumnId: z.string().nullish(),
  jsonSelector: z.string().nullish(),
});

const observationCols = [
  {
    name: "Metadata",
    id: "metadata",
    type: "stringObject",
    internal: 'o."metadata"',
  },
  { name: "Input", id: "input", internal: 'o."input"' },
  { name: "Output", id: "output", internal: 'o."output"' },
];

export const availableTraceEvalVariables = [
  {
    id: "agent",
    display: "Agent",
    availableColumns: observationCols,
  },
  {
    id: "chain",
    display: "Chain",
    availableColumns: observationCols,
  },
  {
    id: "embedding",
    display: "Embedding",
    availableColumns: observationCols,
  },
  {
    id: "evaluator",
    display: "Evaluator",
    availableColumns: observationCols,
  },
  {
    id: "event",
    display: "Event",
    availableColumns: observationCols,
  },
  {
    id: "generation",
    display: "Generation",
    availableColumns: observationCols,
  },
  {
    id: "guardrail",
    display: "Guardrail",
    availableColumns: observationCols,
  },
  {
    id: "retriever",
    display: "Retriever",
    availableColumns: observationCols,
  },
  {
    id: "span",
    display: "Span",
    availableColumns: observationCols,
  },
  {
    id: "tool",
    display: "Tool",
    availableColumns: observationCols,
  },
  {
    id: "trace",
    display: "Trace",
    availableColumns: [
      {
        name: "Metadata",
        id: "metadata",
        type: "stringObject",
        internal: 't."metadata"',
      },
      { name: "Input", id: "input", internal: 't."input"' },
      { name: "Output", id: "output", internal: 't."output"' },
    ],
  },
];

export const availableDatasetEvalVariables = [
  {
    id: "dataset_item",
    display: "Dataset item",
    availableColumns: [
      {
        name: "Metadata",
        id: "metadata",
        type: "stringObject",
        internal: 'd."metadata"',
      },
      { name: "Input", id: "input", internal: 'd."input"' },
      {
        name: "Expected output",
        id: "expected_output",
        internal: 'd."expected_output"',
      },
    ],
  },
  ...availableTraceEvalVariables,
];

export const DEFAULT_TRACE_JOB_DELAY = 10_000;

export const JobTimeScopeZod = z.enum(["NEW", "EXISTING"]);
export type JobTimeScope = z.infer<typeof JobTimeScopeZod>;

export const TimeScopeSchema = z.array(JobTimeScopeZod).default(["NEW"]);

// Simplified variable mapping for observation-based evals.
// Unlike trace-based evals, we don't need objectName since we're directly
// targeting a specific observation - no need to specify which observation to extract from.
export const observationVariableMapping = z.object({
  templateVariable: z.string(), // variable name in the template
  selectedColumnId: z.string(), // column to extract (must match observationEvalVariableColumns.id)
  jsonSelector: z.string().nullish(), // optional JSON path selector
});

export const observationVariableMappingList = z.array(
  observationVariableMapping,
);
export type ObservationVariableMapping = z.infer<
  typeof observationVariableMapping
>;

/**
 * Per-evaluator mapping override for a one-shot batch evaluation. `null`
 * inherits the evaluator version's mapping. Absent from the payload means
 * every selected evaluator inherits.
 */
export const BatchEvalEvaluatorMappingSchema = z.object({
  evaluatorId: z.string().min(1),
  variableMapping: observationVariableMappingList.nullable(),
});
export type BatchEvalEvaluatorMapping = z.infer<
  typeof BatchEvalEvaluatorMappingSchema
>;
