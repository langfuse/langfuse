import { singleFilterList } from "../../interfaces/filters";
import type { ColumnDefinition } from "../../tableDefinitions/types";
import {
  evalDatasetFormFilterCols,
  evalTraceTableCols,
} from "../../tableDefinitions/tracesTable";
import type { FilterCondition, FilterState } from "../../types";
import type { EvalFilterDefinition } from "./filterFields";
import { eventFilterDefinition } from "./spanFilters";
import { experimentEvalFilterColumns } from "./experimentFilters";
import {
  sessionTranscriptFilterDefinition,
  traceTranscriptFilterDefinition,
} from "./traceTranscriptFilters";
import { COMPATIBLE_FILTER_TYPES } from "../../server/clickhouse/filterTypeCompatibility";
import {
  EvalTargetObject,
  type EvalTargetObject as EvalTargetObjectType,
} from "./types";

export type EvaluatorFilterValidationIssueCode =
  | "invalid_filter_shape"
  | "unsupported_column"
  | "incompatible_filter_type";

export type EvaluatorFilterValidationIssue = {
  code: EvaluatorFilterValidationIssueCode;
  message: string;
  index: number | null;
  column: string | null;
  filterType: FilterCondition["type"] | null;
  expectedColumnType?: ColumnDefinition["type"];
};

export type EvaluatorFilterValidationResult = {
  isValid: boolean;
  validatedFilters: FilterState;
  issues: EvaluatorFilterValidationIssue[];
};

const parsedFilterSchema = singleFilterList.nullable();

const TARGET_LABELS: Record<EvalTargetObjectType, string> = {
  [EvalTargetObject.EVENT]: "observation",
  [EvalTargetObject.EXPERIMENT]: "experiment",
  [EvalTargetObject.TRACE_TRANSCRIPT]: "trace",
  [EvalTargetObject.SESSION_TRANSCRIPT]: "session",
  [EvalTargetObject.TRACE]: "legacy trace",
  [EvalTargetObject.DATASET]: "legacy dataset",
};

export const getFilterDefinitionForTarget = (
  targetObject: EvalTargetObjectType,
): EvalFilterDefinition => {
  switch (targetObject) {
    case EvalTargetObject.TRACE:
      return { columns: evalTraceTableCols };
    case EvalTargetObject.DATASET:
      return { columns: evalDatasetFormFilterCols };
    case EvalTargetObject.TRACE_TRANSCRIPT:
      return traceTranscriptFilterDefinition;
    case EvalTargetObject.SESSION_TRANSCRIPT:
      return sessionTranscriptFilterDefinition;
    case EvalTargetObject.EVENT:
      return eventFilterDefinition;
    case EvalTargetObject.EXPERIMENT:
      return { columns: experimentEvalFilterColumns };
  }
};

const findMatchingColumnDefinition = (
  filterColumn: string,
  columns: ColumnDefinition[],
): ColumnDefinition | undefined =>
  columns.find(
    (column) =>
      column.id === filterColumn ||
      column.name === filterColumn ||
      column.aliases?.includes(filterColumn),
  );

export function validateEvaluatorFiltersForTarget(params: {
  targetObject: EvalTargetObjectType;
  filter: unknown;
}): EvaluatorFilterValidationResult {
  const definition = getFilterDefinitionForTarget(params.targetObject);
  const parsedFilter = parsedFilterSchema.safeParse(params.filter);

  if (!parsedFilter.success) {
    return {
      isValid: false,
      validatedFilters: [],
      issues: [
        {
          code: "invalid_filter_shape",
          message:
            "Evaluator filters are invalid. Remove unsupported or incomplete filters and try again.",
          index: null,
          column: null,
          filterType: null,
        },
      ],
    };
  }

  const filters = parsedFilter.data ?? [];

  const issues: EvaluatorFilterValidationIssue[] = filters.flatMap(
    (filter, index): EvaluatorFilterValidationIssue[] => {
      const column = findMatchingColumnDefinition(
        filter.column,
        definition.columns,
      );

      if (!column) {
        return [
          {
            code: "unsupported_column" as const,
            message: `Filter column "${filter.column}" is not supported on ${TARGET_LABELS[params.targetObject]} rules.`,
            index,
            column: filter.column,
            filterType: filter.type,
          },
        ];
      }

      if (
        definition.operators &&
        !definition.operators[filter.type]?.includes(filter.operator)
      ) {
        return [
          {
            code: "invalid_filter_shape",
            message: `Filter operator "${filter.operator}" is not supported on ${TARGET_LABELS[params.targetObject]} rules.`,
            index,
            column: filter.column,
            filterType: filter.type,
          },
        ];
      }

      if (filter.type === "null") {
        return [];
      }

      const compatibleFilterTypes = COMPATIBLE_FILTER_TYPES[column.type];

      if (
        compatibleFilterTypes &&
        compatibleFilterTypes.includes(filter.type)
      ) {
        return [];
      }

      return [
        {
          code: "incompatible_filter_type" as const,
          message: `Filter type "${filter.type}" is not supported for column "${column.name}".`,
          index,
          column: filter.column,
          filterType: filter.type,
          expectedColumnType: column.type,
        },
      ];
    },
  );

  return {
    isValid: issues.length === 0,
    validatedFilters: filters,
    issues,
  };
}
