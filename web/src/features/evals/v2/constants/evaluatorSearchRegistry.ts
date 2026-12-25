import {
  EvalTargetObject,
  getFilterDefinitionForTarget,
  validateEvaluatorFiltersForTarget,
  type TRANSCRIPT_TARGET_OBJECTS,
} from "@langfuse/shared";

import { DATASET_NAME_FILTER_COLUMN } from "@/src/features/evals/v2/utils/datasetNameFilter";
import { RULE_FIELD_REGISTRY } from "@/src/features/evals/v2/constants/ruleSearchRegistry";
import { TRACE_EVAL_HIDDEN_FILTER_COLUMNS } from "@/src/features/evals/v2/constants/traceEvalHiddenFilterColumns";
import {
  createFieldRegistry,
  EVENTS_FIELD_REGISTRY,
  extendFieldRegistryWithColumns,
  type FieldRegistry,
} from "@/src/features/search-bar/lib/fields";

const withDatasetNameAiContext = (
  registry: FieldRegistry,
): FieldRegistry["aiContextFields"] =>
  registry.aiContextFields
    .filter(
      ({ observedOptionsKey }) => observedOptionsKey !== "experimentDatasetId",
    )
    .concat({
      observedOptionsKey: "datasetName",
      promptLabel: "datasetName",
    });

export const EVALUATOR_FIELD_REGISTRY = {
  ...extendFieldRegistryWithColumns(
    EVENTS_FIELD_REGISTRY,
    [DATASET_NAME_FILTER_COLUMN],
    { datasetName: { filterColumn: "experimentDatasetId" } },
  ),
  id: "evaluatorSamples" as const,
  aiContextFields: withDatasetNameAiContext(EVENTS_FIELD_REGISTRY),
};

export const RULE_SAMPLE_FIELD_REGISTRY = {
  ...extendFieldRegistryWithColumns(
    RULE_FIELD_REGISTRY,
    [DATASET_NAME_FILTER_COLUMN],
    { datasetName: { filterColumn: "experimentDatasetId" } },
  ),
  id: "ruleSamples" as const,
  aiContextFields: withDatasetNameAiContext(RULE_FIELD_REGISTRY),
};

type TranscriptTargetObject = (typeof TRANSCRIPT_TARGET_OBJECTS)[number];

/** The transcript rule filter columns and operators that transcript eval pickers offer. */
function transcriptSampleFieldRegistry(
  targetObject: TranscriptTargetObject,
  searchPlaceholder: string,
) {
  const columnIds = new Set(
    getFilterDefinitionForTarget(targetObject)
      .columns.map((column) => column.id)
      .filter((id) => !TRACE_EVAL_HIDDEN_FILTER_COLUMNS.has(id)),
  );
  return createFieldRegistry({
    ...RULE_FIELD_REGISTRY,
    fields: RULE_FIELD_REGISTRY.fields.filter((field) =>
      columnIds.has(field.filterColumn ?? field.id),
    ),
    columns: RULE_FIELD_REGISTRY.columns.filter((column) =>
      columnIds.has(column.id),
    ),
    searchExamples: [
      "traceName:support-chat",
      "tags:billing",
      "env:production",
    ],
    searchPlaceholder,
    aiFilterPrompt: false,
    aiContextFields: [],
    filterStateErrors: (filters) =>
      validateEvaluatorFiltersForTarget({
        targetObject,
        filter: filters,
      }).issues.map(({ message }) => message),
  });
}

export const TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY =
  transcriptSampleFieldRegistry(
    EvalTargetObject.TRACE_TRANSCRIPT,
    "Search: matches traces where at least one observation matches all of these filters",
  );

export const TRANSCRIPT_SAMPLE_FIELD_REGISTRIES = {
  [EvalTargetObject.TRACE_TRANSCRIPT]: TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY,
  [EvalTargetObject.SESSION_TRANSCRIPT]: transcriptSampleFieldRegistry(
    EvalTargetObject.SESSION_TRANSCRIPT,
    "Search: matches sessions where at least one observation matches all of these filters",
  ),
} satisfies Record<TranscriptTargetObject, FieldRegistry>;
