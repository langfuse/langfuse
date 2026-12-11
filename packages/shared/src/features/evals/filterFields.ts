import { ObservationLevel, ObservationType } from "../../domain/observations";
import { isRootObservation } from "../../eventsTable";
import type { ColumnDefinition } from "../../tableDefinitions/types";
import type { FilterCondition } from "../../types";
import type {
  ObservationEvalFilterFields,
  ObservationForEval,
} from "./observationForEval";

export type EvalFilterDefinition = {
  columns: ColumnDefinition[];
  /** When supplied, omitted filter types and operators are unsupported. */
  operators?: Partial<
    Record<FilterCondition["type"], readonly FilterCondition["operator"][]>
  >;
};

/** A filter column and the observation field it reads. */
type EvalFilterFieldDefinition = ColumnDefinition & {
  internal: keyof ObservationForEval;
};

export const evalFilterFields = {
  type: {
    name: "Type",
    id: "type",
    type: "stringOptions",
    internal: "type",
    options: Object.values(ObservationType).map((key) => ({ value: key })),
  },
  name: {
    name: "Name",
    id: "name",
    type: "stringOptions",
    internal: "name",
    options: [], // to be filled at runtime
  },
  environment: {
    name: "Environment",
    id: "environment",
    type: "stringOptions",
    internal: "environment",
    options: [], // to be filled at runtime
  },
  level: {
    name: "Status",
    id: "level",
    type: "stringOptions",
    internal: "level",
    options: Object.values(ObservationLevel).map((key) => ({ value: key })),
    aliases: ["Level"],
  },
  version: {
    name: "Version",
    id: "version",
    type: "string",
    internal: "version",
    nullable: true,
  },
  release: {
    name: "Release",
    id: "release",
    type: "string",
    internal: "release",
    nullable: true,
  },
  statusMessage: {
    name: "Status Message",
    id: "statusMessage",
    type: "string",
    internal: "status_message",
    nullable: true,
  },
  providedModelName: {
    name: "Provided Model Name",
    id: "providedModelName",
    type: "string",
    internal: "provided_model_name",
    nullable: true,
  },
  promptName: {
    name: "Prompt Name",
    id: "promptName",
    type: "string",
    internal: "prompt_name",
    nullable: true,
  },
  promptVersion: {
    name: "Prompt Version",
    id: "promptVersion",
    type: "number",
    internal: "prompt_version",
    nullable: true,
  },
  traceName: {
    name: "Trace Name",
    id: "traceName",
    type: "stringOptions",
    internal: "trace_name",
    options: [], // to be filled at runtime
    nullable: true,
  },
  userId: {
    name: "User ID",
    id: "userId",
    type: "string",
    internal: "user_id",
    nullable: true,
  },
  sessionId: {
    name: "Session ID",
    id: "sessionId",
    type: "string",
    internal: "session_id",
    nullable: true,
  },
  tags: {
    name: "Tags",
    id: "tags",
    type: "arrayOptions",
    internal: "tags",
    options: [], // to be filled at runtime
  },
  metadata: {
    name: "Metadata",
    id: "metadata",
    type: "stringObject",
    internal: "metadata",
  },
  isRootObservation: {
    name: "Is Root Observation",
    id: "isRootObservation",
    type: "boolean",
    internal: "is_app_root",
  },
  parentObservationId: {
    name: "Parent Observation",
    id: "parentObservationId",
    type: "null",
    internal: "parent_span_id",
    nullable: true,
  },
  experimentId: {
    name: "Experiment ID",
    id: "experimentId",
    type: "stringOptions",
    internal: "experiment_id",
    options: [], // to be filled at runtime
    nullable: true,
  },
  experimentName: {
    name: "Experiment Name",
    id: "experimentName",
    type: "string",
    internal: "experiment_name",
    nullable: true,
  },
  isExperimentItemRootSpan: {
    name: "Is Experiment Item Root Span",
    id: "isExperimentItemRootSpan",
    type: "boolean",
    internal: "experiment_item_root_span_id",
  },
  calledToolNames: {
    name: "Called Tool Names",
    id: "calledToolNames",
    type: "arrayOptions",
    internal: "tool_call_names",
    options: [], // to be filled at runtime
  },
  toolCalls: {
    name: "Tool Call Count",
    id: "toolCalls",
    type: "number",
    internal: "tool_call_count",
    step: 1,
    min: 0,
  },
  experimentDatasetId: {
    name: "Dataset",
    id: "experimentDatasetId",
    type: "stringOptions",
    internal: "experiment_dataset_id",
    options: [], // to be filled at runtime
  },
} satisfies Record<string, EvalFilterFieldDefinition>;

/** The observation fields that filter columns read, taken from `evalFilterFields`. */
export type ObservationEvalFilterColumnInternal =
  (typeof evalFilterFields)[keyof typeof evalFilterFields]["internal"];

export type ObservationEvalColumnDef = ColumnDefinition & {
  internal: ObservationEvalFilterColumnInternal;
};

const evalFilterFieldsById = new Map<string, ObservationEvalColumnDef>(
  Object.values(evalFilterFields).map((column) => [column.id, column]),
);

function findEventEvalFilterColumn(column: string) {
  return (
    evalFilterFieldsById.get(column) ??
    [...evalFilterFieldsById.values()].find(
      (field) => field.name === column || field.aliases?.includes(column),
    )
  );
}

const normalizeEnumFilterValue = (
  value: string,
  column: ObservationEvalColumnDef,
) => {
  const options = "options" in column ? (column.options ?? []) : [];
  const option = options.find(
    (option) =>
      "value" in option && option.value.toLowerCase() === value.toLowerCase(),
  );
  return option && "value" in option ? option.value : value;
};

export function normalizeEventEvalFilterCondition(
  filter: FilterCondition,
): FilterCondition {
  const column = findEventEvalFilterColumn(filter.column);
  if (!column) return filter;
  if (
    filter.type !== "stringOptions" ||
    (column.internal !== "type" && column.internal !== "level")
  ) {
    return { ...filter, column: column.id };
  }
  return {
    ...filter,
    column: column.id,
    value: filter.value.map((value) => normalizeEnumFilterValue(value, column)),
  };
}

/**
 * Columns whose events storage is non-nullable, so a missing value is `''` or
 * `[]`. Null filters on them must treat empty as null to match ClickHouse.
 */
export const evalFilterEmptyEqualsNullColumns: ReadonlySet<string> = new Set(
  Object.values(evalFilterFields)
    .filter(
      (column) =>
        column.type === "string" ||
        column.type === "stringOptions" ||
        column.type === "arrayOptions" ||
        column.id === "parentObservationId",
    )
    .map((column) => column.id),
);

/**
 * Field mapper for observation eval filters.
 * Maps camelCase filter column IDs to snake_case observation fields.
 * Uses the shared field definitions independently of each target's filter list.
 *
 * @param observation - The observation data object
 * @param column - The camelCase column ID from filter definitions
 * @returns The value from the observation object
 */
export function mapEventEvalFilterColumnIdToField(
  observation: ObservationEvalFilterFields,
  column: string,
) {
  const columnMapping = findEventEvalFilterColumn(column);
  if (!columnMapping) {
    return undefined;
  }

  if (columnMapping.id === "isRootObservation") {
    return isRootObservation({
      parentObservationId: observation.parent_span_id,
      isAppRoot: observation.is_app_root,
    });
  }

  if (columnMapping.id === "isExperimentItemRootSpan") {
    return (
      observation.experiment_item_root_span_id !== null &&
      observation.experiment_item_root_span_id === observation.span_id
    );
  }

  const value = observation[columnMapping.internal];
  return typeof value === "string" &&
    (columnMapping.internal === "type" || columnMapping.internal === "level")
    ? normalizeEnumFilterValue(value, columnMapping)
    : value;
}
