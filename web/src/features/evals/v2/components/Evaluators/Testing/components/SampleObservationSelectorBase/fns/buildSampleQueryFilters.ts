/* eslint-disable @repo/export-rules */
import type { ColumnDefinition, FilterState } from "@langfuse/shared";

import type { ObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import {
  INTERNAL_EVALUATION_ENVIRONMENTS,
  OBSERVATION_EVAL_EXCLUDED_ENVIRONMENTS,
} from "@/src/features/evals/v2/constants/experimentAndEvalFilters";

type SampleEnvironmentOptions = {
  includePromptExperiments?: boolean;
};

const ALL_INTERNAL_ENVIRONMENT_SET: ReadonlySet<string> = new Set(
  INTERNAL_EVALUATION_ENVIRONMENTS,
);
const OBSERVATION_EVAL_EXCLUDED_ENVIRONMENT_SET: ReadonlySet<string> = new Set(
  OBSERVATION_EVAL_EXCLUDED_ENVIRONMENTS,
);

function getExcludedEnvironmentSet(
  includePromptExperiments: boolean,
): ReadonlySet<string> {
  return includePromptExperiments
    ? OBSERVATION_EVAL_EXCLUDED_ENVIRONMENT_SET
    : ALL_INTERNAL_ENVIRONMENT_SET;
}

export function buildSampleQueryFilters(
  visibleFilters: FilterState,
  additionalFilters: FilterState = [],
  options: SampleEnvironmentOptions = {},
): FilterState {
  const excludedEnvironments = options.includePromptExperiments
    ? OBSERVATION_EVAL_EXCLUDED_ENVIRONMENTS
    : INTERNAL_EVALUATION_ENVIRONMENTS;

  return [
    ...visibleFilters,
    {
      column: "environment",
      type: "stringOptions",
      operator: "none of",
      value: [...excludedEnvironments],
    },
    ...additionalFilters,
  ];
}

export function removeInternalEvaluationEnvironmentColumnOptions(
  columns: ColumnDefinition[],
  options: SampleEnvironmentOptions = {},
): ColumnDefinition[] {
  const internalEnvironments = getExcludedEnvironmentSet(
    Boolean(options.includePromptExperiments),
  );
  return columns.map((column) => {
    if (column.id !== "environment" || column.type !== "stringOptions") {
      return column;
    }
    return {
      ...column,
      options: column.options.filter(
        ({ value }) => !internalEnvironments.has(value),
      ),
    };
  });
}

export function removeInternalEvaluationEnvironmentOptions(
  observed: ObservedOptions | undefined,
  options: SampleEnvironmentOptions = {},
): ObservedOptions | undefined {
  if (observed?.environment === undefined) return observed;

  const internalEnvironments = getExcludedEnvironmentSet(
    Boolean(options.includePromptExperiments),
  );
  return {
    ...observed,
    environment: observed.environment.filter(
      ({ value }) => !internalEnvironments.has(value),
    ),
  };
}
