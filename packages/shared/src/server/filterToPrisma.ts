/* eslint-disable @typescript-eslint/no-use-before-define */
import { Prisma } from "@prisma/client";
import {
  ColumnDefinition,
  type PostgresEnum,
  type TableNames,
} from "../tableDefinitions/types";

import { FilterState } from "../types";
import { filterOperators, timeFilter } from "../interfaces/filters";
import { z } from "zod";
import { logger } from "./index";
import { InvalidRequestError } from "../errors/InvalidRequestError";
import { escapeSqlLikePattern } from "./utils/sqlLike";

const operatorReplacements = {
  "any of": "IN",
  "none of": "NOT IN",
  contains: "ILIKE",
  "does not contain": "NOT ILIKE",
  "starts with": "ILIKE",
  "ends with": "ILIKE",
};

const likeOperators = [
  "contains",
  "does not contain",
  "starts with",
  "ends with",
];

const arrayOperatorReplacements = {
  "any of": "&&",
  "all of": "@>",
  "none of": "&&",
};

/**
 * SECURITY: This function must only be used, when all its inputs were verified with zod.
 */
export function tableColumnsToSqlFilterAndPrefix(
  filters: FilterState,
  tableColumns: ColumnDefinition[],
  table: TableNames,
): Prisma.Sql {
  const sql = tableColumnsToSqlFilter(filters, tableColumns, table);
  if (sql === Prisma.empty) {
    return Prisma.empty;
  }
  return Prisma.join([Prisma.raw("AND "), sql], "");
}

/**
 * SECURITY: This function must only be used, when all its inputs were verified with zod.
 * Converts filter state and table columns to a Prisma SQL filter.
 */
export function tableColumnsToSqlFilter(
  filters: FilterState,
  tableColumns: ColumnDefinition[],
  table: TableNames,
): Prisma.Sql {
  const internalFilters = filters.map((filter) => {
    // Get column definition to map column to internal name, e.g. "t.id"
    const col = tableColumns.find(
      (c) =>
        // TODO: Only use id instead of name
        c.name === filter.column || c.id === filter.column,
    );
    if (!col) {
      logger.error("Invalid filter column", filter.column);
      throw new InvalidRequestError("Invalid filter column: " + filter.column);
    }
    const postgresEnum =
      col.type === "stringOptions" ? col.postgresEnum : undefined;
    // Only option lists compare as the enum; other filter types keep text semantics.
    const colPrisma = Prisma.raw(
      postgresEnum && filter.type !== "stringOptions"
        ? `${col.internal}::text`
        : col.internal,
    );
    return {
      condition: filter,
      internalColumn: colPrisma,
      column: col,
      table: table,
      postgresEnum,
    };
  });

  // An empty `all of` / `none of` array selection is a facet waiting for a
  // selection (see `arrayOptionsFilter`); it constrains nothing.
  const activeFilters = internalFilters.filter(
    ({ condition }) =>
      condition.type !== "arrayOptions" || condition.value.length > 0,
  );

  const statements = activeFilters.map((filterAndColumn) => {
    const filter = filterAndColumn.condition;
    if (filter.type === "stringOptions" && filterAndColumn.postgresEnum) {
      return enumOptionsFilterToSql(
        filterAndColumn.internalColumn,
        filter,
        filterAndColumn.postgresEnum,
      );
    }
    const operatorPrisma = (() => {
      if (filter.type === "arrayOptions") {
        return Prisma.raw(
          arrayOperatorReplacements[
            filter.operator as keyof typeof arrayOperatorReplacements
          ],
        );
      }
      if (filter.operator in operatorReplacements) {
        return Prisma.raw(
          operatorReplacements[
            filter.operator as keyof typeof operatorReplacements
          ],
        );
      }
      return Prisma.raw(filter.operator);
    })(); //checked by zod

    // Get prisma value
    let valuePrisma: Prisma.Sql;
    switch (filter.type) {
      case "datetime":
        valuePrisma = Prisma.sql`${filter.value}::timestamp with time zone at time zone 'UTC'`;
        break;
      case "number":
      case "numberObject":
        valuePrisma = Prisma.sql`${filter.value.toString()}::DOUBLE PRECISION`;
        break;
      case "string":
      case "stringObject":
        // ILIKE treats `_`, `%` and `\` in the value as pattern characters
        valuePrisma = likeOperators.includes(filter.operator)
          ? Prisma.sql`${escapeSqlLikePattern(filter.value)}`
          : Prisma.sql`${filter.value}`;
        break;
      case "stringOptions":
        valuePrisma = Prisma.sql`(${Prisma.join(
          filter.value.map((v) => Prisma.sql`${v}`),
        )})`;
        break;
      case "arrayOptions":
        valuePrisma = Prisma.sql`ARRAY[${Prisma.join(
          filter.value.map((v) => Prisma.sql`${v}`),
          ", ",
        )}] `;
        break;
      case "boolean":
        valuePrisma = Prisma.sql`${filter.value}`;
        break;
      case "categoryOptions":
        // LFE-4815: Support category options in postgres
        logger.warn("Category options not supported in postgres yet");
        throw new Error("Category options not supported in postgres yet");
      case "booleanObject":
        logger.warn("Boolean object filters not supported in postgres yet");
        throw new Error("Boolean object filters not supported in postgres yet");
      case "null":
        valuePrisma = Prisma.sql``;
        break;
      case "positionInTrace":
        logger.warn("Position-in-trace filters are not supported in postgres");
        throw new Error("Position-in-trace filters not supported in postgres");
    }
    if (filter.type === "string" && filter.operator === "is not empty") {
      return Prisma.sql`(${filterAndColumn.internalColumn} IS NOT NULL AND ${filterAndColumn.internalColumn} <> '')`;
    }

    if (
      filter.type === "stringObject" &&
      (filter.operator === "is set" || filter.operator === "is not set")
    ) {
      // Key presence, mirroring the ClickHouse `has`/`mapContains` semantics.
      // COALESCE handles a NULL column (no metadata at all) as "key absent".
      const keyExists = Prisma.sql`COALESCE(jsonb_exists(${filterAndColumn.internalColumn}::jsonb, ${filter.key}), false)`;
      return filter.operator === "is set"
        ? keyExists
        : Prisma.sql`NOT ${keyExists}`;
    }

    const jsonKeyPrisma =
      filter.type === "stringObject" || filter.type === "numberObject"
        ? Prisma.sql`->>${filter.key}`
        : Prisma.empty;
    const [cast1, cast2] =
      filter.type === "numberObject"
        ? [Prisma.raw("cast("), Prisma.raw(" as double precision)")]
        : [Prisma.empty, Prisma.empty];
    const [valuePrefix, valueSuffix] =
      filter.type === "string" || filter.type === "stringObject"
        ? [
            ["contains", "does not contain", "ends with"].includes(
              filter.operator,
            )
              ? Prisma.raw("'%' || ")
              : Prisma.empty,
            ["contains", "does not contain", "starts with"].includes(
              filter.operator,
            )
              ? Prisma.raw(" || '%'")
              : Prisma.empty,
          ]
        : [Prisma.empty, Prisma.empty];
    const [funcPrisma1, funcPrisma2] =
      filter.type === "arrayOptions" && filter.operator === "none of"
        ? [Prisma.raw("NOT ("), Prisma.raw(")")]
        : [Prisma.empty, Prisma.empty];

    return Prisma.sql`${funcPrisma1}${cast1}${filterAndColumn.internalColumn}${jsonKeyPrisma}${cast2} ${operatorPrisma} ${valuePrefix}${valuePrisma}${castValueToPostgresTypes(filterAndColumn.column, filterAndColumn.table)}${valueSuffix}${funcPrisma2}`;
  });
  if (statements.length === 0) {
    return Prisma.empty;
  }
  // FOR SECURITY: We join the statements with " AND " to prevent SQL injection.
  // IF WE EVER CHANGE THIS, WE MUST ENSURE THAT USERS ONLY ACCESS THE DATA THEY ARE ALLOWED TO.
  // Example: Or condition on charts API on projectId would break this.
  return Prisma.join(statements, " AND ");
}

const castValueToPostgresTypes = (
  column: ColumnDefinition,
  table: TableNames,
) => {
  return column.name === "type" &&
    (table === "observations" ||
      table === "traces_observations" ||
      table === "traces_observationsview" ||
      table === "traces_parent_observation_scores")
    ? Prisma.sql`::"ObservationType"`
    : Prisma.empty;
};

/**
 * Compares an enum column with each option cast to the enum. Prisma binds
 * values as text, and Postgres has no `enum = text` operator.
 */
const enumOptionsFilterToSql = (
  column: Prisma.Sql,
  filter: Extract<FilterState[number], { type: "stringOptions" }>,
  postgresEnum: PostgresEnum,
): Prisma.Sql => {
  // Unknown values match no row, and Postgres rejects them as enum literals.
  const known = filter.value.filter((v) => postgresEnum.values.includes(v));
  if (known.length === 0) {
    return Prisma.raw(filter.operator === "none of" ? "TRUE" : "FALSE");
  }
  const enumType = Prisma.raw(`"${postgresEnum.typeName}"`);
  const operator = Prisma.raw(filter.operator === "none of" ? "NOT IN" : "IN");
  return Prisma.sql`${column} ${operator} (${Prisma.join(
    known.map((v) => Prisma.sql`${v}::${enumType}`),
  )})`;
};

const dateOperators = filterOperators["datetime"];

export const datetimeFilterToPrismaSql = (
  safeColumn: string,
  operator: (typeof dateOperators)[number],
  value: Date,
) => {
  if (!dateOperators.includes(operator)) {
    throw new Error("Invalid operator: " + operator);
  }
  if (isNaN(value.getTime())) {
    throw new TypeError("Invalid date: " + value.toString());
  }

  return Prisma.sql`AND ${Prisma.raw(safeColumn)} ${Prisma.raw(
    operator,
  )} ${value}::timestamp with time zone at time zone 'UTC'`;
};

export const datetimeFilterToPrisma = (
  timestampFilter: z.infer<typeof timeFilter>,
) => {
  const prismaTimestampFilter = (() => {
    if (timestampFilter.operator === ">=") {
      return { gte: timestampFilter.value };
    }
    if (timestampFilter.operator === ">") {
      return { gt: timestampFilter.value };
    }
    if (timestampFilter.operator === "<=") {
      return { lte: timestampFilter.value };
    }
    if (timestampFilter.operator === "<") {
      return { lt: timestampFilter.value };
    }
    return {};
  })();
  return prismaTimestampFilter;
};
