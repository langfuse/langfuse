import type { EventsScalarFieldId } from "../server/repositories/events-predicate-fields";

export type UiColumnMatchable = Readonly<{
  uiTableName: string;
  uiTableId: string;
  aliases?: readonly string[];
}>;

export type UiColumnMappings = readonly UiColumnMapping[];

export type UiColumnMapping = UiColumnMatchable &
  Readonly<{
    clickhouseTableName: string;
    clickhouseSelect: string;
    clickhouseTypeOverwrite?: string;
    queryPrefix?: string;
    emptyEqualsNull?: boolean;
    /**
     * '' matches `is null` / `is not null` only. String operators still treat
     * '' as a value, so `does not contain` and `none of` keep matching it.
     */
    nullEmptyEqualsNull?: boolean;
    /** An empty array matches `is null` / `is not null`. */
    emptyArrayEqualsNull?: boolean;
    /**
     * Field id of the events predicate whose lowering this column reads; its
     * null filter takes the field's emptiness rule.
     */
    eventsFieldId?: EventsScalarFieldId;
  }>;

export const matchesUiColumnMapping = (
  columnDef: UiColumnMatchable,
  column: string | undefined,
): boolean => {
  if (column === undefined) {
    return false;
  }

  return (
    columnDef.uiTableId === column ||
    columnDef.uiTableName === column ||
    columnDef.aliases?.includes(column) === true
  );
};

export const findUiColumnMapping = <T extends UiColumnMatchable>(
  columnDefs: readonly T[],
  column: string | undefined,
): T | undefined => {
  return columnDefs.find((columnDef) =>
    matchesUiColumnMapping(columnDef, column),
  );
};

export type SingleValueOption = {
  value: string;
  count?: number;
  displayValue?: string; // FIX: Temporary workaround: Used to display a different value than the actual value since multiSelect doesn't support key-value pairs
};

export type MultiValueOption = {
  label: string;
  values: string[];
};

export type OptionsDefinition = SingleValueOption | MultiValueOption;

/**
 * A Postgres enum type. Comparing the column itself, rather than `col::text`,
 * lets the planner use the column's statistics.
 */
export type PostgresEnum = { typeName: string; values: readonly string[] };

type ColumnShape =
  | {
      name: string;
      id: string;
      type: "number" | "string" | "datetime" | "boolean" | "null";
      nullable?: boolean;
      aliases?: string[];
      /** Step for number inputs (e.g. 1 for integers). Defaults to 0.01 in UI. */
      step?: number;
      /** Minimum value for number inputs. */
      min?: number;
      /** Optional suggestions whose values are persisted while displayValue is rendered. */
      options?: Array<SingleValueOption>;
    }
  | {
      name: string;
      id: string;
      type: "positionInTrace";
      nullable?: boolean;
      aliases?: string[];
    }
  | {
      name: string;
      id: string;
      type: "stringOptions";
      options: Array<SingleValueOption>;
      nullable?: boolean;
      aliases?: string[]; // Used for backward compatibility with legacy column names, e.g. "traces.name" → "traces.traceName"
      /** Set when `internal` is a Postgres enum column; option filters then compare it as the enum. */
      postgresEnum?: PostgresEnum;
    }
  | {
      name: string;
      id: string;
      type: "arrayOptions";
      options: Array<SingleValueOption>;
      nullable?: boolean;
      aliases?: string[];
    }
  | {
      name: string;
      id: string;
      type: "stringObject" | "numberObject" | "booleanObject";
      keyOptions?: Array<string>;
      /** A metadata column whose rows also offer numeric comparisons (`numberObject`). */
      numericValues?: boolean;
      nullable?: boolean;
      aliases?: string[];
    }
  | {
      name: string;
      id: string;
      type: "categoryOptions";
      options: Array<MultiValueOption>;
      nullable?: boolean;
      aliases?: string[];
    };

/**
 * A filterable UI column: what the filter UI and the filter-state parser read.
 * It need not carry `internal`; the events columns don't.
 */
export type UiColumnDefinition = ColumnShape & { internal?: string };

/** A UI column whose filters render `internal`, its SQL expression. */
export type ColumnDefinition = ColumnShape & { internal: string };

export const tableNames = [
  "traces",
  "traces_observations",
  "traces_observationsview",
  "observations",
  "traces_scores",
  "traces_metrics",
  "traces_parent_observation_scores",
  "sessions",
  "prompts",
  "users",
  "job_executions",
  "evaluation_rules",
  "dataset_items",
  "annotation_queue_assignments",
  "dataset_item_events",
] as const;

export type TableNames = (typeof tableNames)[number];

export type TableDefinitions = {
  [tableName: string]: {
    table: string;
    columns: ColumnDefinition[];
  };
};
