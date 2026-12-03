/* eslint-disable @typescript-eslint/no-use-before-define */
import { FTS_MATCH_OPERATOR } from "../../../interfaces/filters";
import { type EventsTableFilterState } from "../../../types";
import { eventsTableCols } from "../../../eventsTable";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { isValidTableName } from "../../clickhouse/schemaUtils";
import { logger } from "../../logger";
import {
  findUiColumnMapping,
  type ColumnDefinition,
  type UiColumnMappings,
} from "../../../tableDefinitions/types";

import { COMPATIBLE_FILTER_TYPES } from "../../clickhouse/filterTypeCompatibility";
import {
  StringFilter,
  DateTimeFilter,
  StringOptionsFilter,
  CategoryOptionsFilter,
  FilterList,
  NumberFilter,
  ArrayOptionsFilter,
  BooleanFilter,
  BooleanObjectFilter,
  NumberObjectFilter,
  StringObjectFilter,
  NullFilter,
} from "./clickhouse-filter";
import { assertValidFtsMatchFilter, isFtsEventsTable } from "./fts";
import {
  EVENTS_FIELD_LOWERINGS,
  eventsFieldSql,
  type ScalarFieldLowering,
} from "../../repositories/events-predicate-fields";

class QueryBuilderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryBuilderError";
  }
}

const LEGACY_SCORE_FILTER_COLUMNS: Partial<
  Record<EventsTableFilterState[number]["type"], string>
> = {
  categoryOptions: "score_categories",
  numberObject: "scores_avg",
  booleanObject: "score_booleans",
};

export const resolveLegacyScoreFilterColumn = (
  filter: EventsTableFilterState[number],
  columnMapping: UiColumnMappings,
): string => {
  if (filter.column.toLowerCase() !== "scores") {
    return filter.column;
  }

  const typedColumn = LEGACY_SCORE_FILTER_COLUMNS[filter.type];

  if (!typedColumn) {
    throw new InvalidRequestError(
      `Invalid filter type '${filter.type}' for legacy score column '${filter.column}'. Expected one of 'categoryOptions', 'numberObject', or 'booleanObject'.`,
    );
  }

  // The legacy scores mapping aliases only the numeric score aggregate.
  // Categorical and boolean filters must resolve to their typed mappings.
  if (
    filter.type === "numberObject" &&
    !findUiColumnMapping(columnMapping, typedColumn)
  ) {
    return filter.column;
  }

  return typedColumn;
};

// This function ensures that the user only selects valid columns from the clickhouse schema.
// The filter property in this column needs to be zod verified.
// User input for values (e.g. project_id = <value>) are sent to Clickhouse as parameters to prevent SQL injection
/** @deprecated Builds legacy SQL-text filters. Events: `fromFilterState` + `lowerEventsPredicate`; traces, observations, scores: none yet (query-ast README, "Migrating from the legacy builders"). */
export const createFilterFromFilterState = (
  filter: EventsTableFilterState,
  columnMapping: UiColumnMappings,
  columnDefinitions?: ColumnDefinition[],
) => {
  const applicableFilters = filter.filter(
    (frontEndFilter) => frontEndFilter.type !== "positionInTrace",
  );

  return applicableFilters.map((frontEndFilter) => {
    const filterColumn = resolveLegacyScoreFilterColumn(
      frontEndFilter,
      columnMapping,
    );
    // checks if the column exists in the clickhouse schema
    const column = matchAndVerifyTracesUiColumn(
      frontEndFilter,
      columnMapping,
      filterColumn,
    );

    if (columnDefinitions && frontEndFilter.type !== "null") {
      const colDef = columnDefinitions.find((c) => c.id === column.uiTableId);
      if (colDef) {
        const compatible = COMPATIBLE_FILTER_TYPES[colDef.type];
        if (compatible && !compatible.includes(frontEndFilter.type)) {
          throw new InvalidRequestError(
            `Invalid filter type '${frontEndFilter.type}' for column '${frontEndFilter.column}'. Expected filter type '${colDef.type}'.`,
          );
        }
      }
    }

    validateEventsTableMatchesFilter(frontEndFilter, column);

    switch (frontEndFilter.type) {
      case "string":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new StringFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          value: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
          emptyEqualsNull: column.emptyEqualsNull,
        });
      case "datetime":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new DateTimeFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          value: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
        });
      case "stringOptions":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new StringOptionsFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          values: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
          emptyEqualsNull: column.emptyEqualsNull,
        });
      case "categoryOptions":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new CategoryOptionsFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          key: frontEndFilter.key,
          values: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
        });
      case "number":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new NumberFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          value: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
          clickhouseTypeOverwrite: column.clickhouseTypeOverwrite,
        });
      case "arrayOptions":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new ArrayOptionsFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          values: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
        });
      case "boolean":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new BooleanFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          value: frontEndFilter.value,
          operator: frontEndFilter.operator,
          tablePrefix: column.queryPrefix,
        });
      case "numberObject":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new NumberObjectFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          key: frontEndFilter.key,
          operator: frontEndFilter.operator,
          value: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
        });
      case "booleanObject":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new BooleanObjectFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          key: frontEndFilter.key,
          operator: frontEndFilter.operator,
          value: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
        });
      case "stringObject":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new StringObjectFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          key: frontEndFilter.key,
          value: frontEndFilter.value,
          tablePrefix: column.queryPrefix,
        });
      case "null":
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        return new NullFilter({
          clickhouseTable: column.clickhouseTableName,
          field: column.clickhouseSelect,
          operator: frontEndFilter.operator,
          tablePrefix: column.queryPrefix,
          ...resolveNullFilterEmptiness(column, columnDefinitions),
        });
      default:
        // eslint-disable-next-line no-case-declarations
        const exhaustiveCheck: never = frontEndFilter;
        logger.error(`Invalid filter type: ${JSON.stringify(exhaustiveCheck)}`);
        throw new QueryBuilderError(`Invalid filter type`);
    }
  });
};

// Events columns follow the predicate lowering (`lowerNull`): the mapping SQL is
// rendered from `EVENTS_FIELD_LOWERINGS`, so the field with the same SQL gives
// its kind. A missing array is empty and a missing string is ''. Other columns
// (e.g. dashboard expressions) only read array emptiness from their definition.
const resolveNullFilterEmptiness = (
  column: UiColumnMappings[number],
  columnDefinitions?: ColumnDefinition[],
) => {
  const isEventsColumn = isFtsEventsTable(column.clickhouseTableName);
  const lowering = isEventsColumn
    ? eventsFieldLoweringBySql().get(column.clickhouseSelect)
    : undefined;
  if (lowering) {
    return {
      emptyEqualsNull:
        column.emptyEqualsNull ||
        lowering.emptyEqualsNull ||
        lowering.kind === "string",
      emptyArrayEqualsNull: lowering.kind === "array",
    };
  }
  const columnType = (
    columnDefinitions?.find((c) => c.id === column.uiTableId) ??
    (isEventsColumn
      ? eventsTableCols.find((c) => c.id === column.uiTableId)
      : undefined)
  )?.type;
  return {
    emptyEqualsNull: column.emptyEqualsNull,
    emptyArrayEqualsNull: columnType === "arrayOptions",
  };
};

let loweringBySql: Map<string, ScalarFieldLowering> | undefined;
const eventsFieldLoweringBySql = () => {
  if (!loweringBySql) {
    loweringBySql = new Map(
      Object.entries(EVENTS_FIELD_LOWERINGS).flatMap(([id, lowering]) =>
        lowering.kind === "metadata"
          ? []
          : [[eventsFieldSql(id), lowering] as const],
      ),
    );
  }
  return loweringBySql;
};

const validateEventsTableMatchesFilter = (
  filter: EventsTableFilterState[number],
  column: UiColumnMappings[number],
) => {
  if (!("operator" in filter) || filter.operator !== FTS_MATCH_OPERATOR) {
    return;
  }

  if (filter.type === "string") {
    assertValidFtsMatchFilter({
      filterType: "string",
      clickhouseTable: column.clickhouseTableName,
      field: column.clickhouseSelect,
      value: filter.value,
    });
    return;
  } else if (filter.type === "stringObject") {
    assertValidFtsMatchFilter({
      filterType: "stringObject",
      clickhouseTable: column.clickhouseTableName,
      field: column.clickhouseSelect,
      value: filter.value,
    });
    return;
  }

  throw new QueryBuilderError(`Invalid filter type`);
};

const matchAndVerifyTracesUiColumn = (
  filter: EventsTableFilterState[number],
  uiTableDefinitions: UiColumnMappings,
  filterColumn = filter.column,
) => {
  // tries to match the column name to the clickhouse table name
  const uiTable = findUiColumnMapping(uiTableDefinitions, filterColumn);

  if (!uiTable) {
    const errorMessage = `Column ${filterColumn} does not match a UI / CH table mapping.`;
    logger.error(errorMessage, {
      filterColumn,
      filterType: filter.type,
      availableColumns: uiTableDefinitions.map(
        (col) => col.uiTableId ?? col.uiTableName,
      ),
    });
    throw new InvalidRequestError(errorMessage);
  }

  if (!isValidTableName(uiTable.clickhouseTableName)) {
    throw new QueryBuilderError(
      `Invalid clickhouse table name: ${uiTable.clickhouseTableName}`,
    );
  }

  return uiTable;
};

export function getProjectIdDefaultFilter(
  projectId: string,
  opts: { tracesPrefix: string },
): {
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  tracesFilter: FilterList;
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  scoresFilter: FilterList;
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  observationsFilter: FilterList;
} {
  return {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    tracesFilter: new FilterList([
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      new StringFilter({
        clickhouseTable: "traces",
        field: "project_id",
        operator: "=",
        value: projectId,
        tablePrefix: opts.tracesPrefix,
      }),
    ]),
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    scoresFilter: new FilterList([
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      new StringFilter({
        clickhouseTable: "scores",
        field: "project_id",
        operator: "=",
        value: projectId,
      }),
    ]),
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    observationsFilter: new FilterList([
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      new StringFilter({
        clickhouseTable: "observations",
        field: "project_id",
        operator: "=",
        value: projectId,
      }),
    ]),
  };
}
