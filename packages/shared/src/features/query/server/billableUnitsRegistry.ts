/**
 * The billable-units view (`billableUnitsView` in `../dataModel.ts`) as
 * query-AST expressions: every dimension and measure, keyed by the view's
 * names, and the filter conditions on the columns the view can filter by.
 * Server-only; names, labels and the other view metadata stay in
 * `dataModel.ts`, which the client imports. Entries read the
 * `billable_events` ledger as `b`. A filter on `metadata` throws: the ledger
 * has no metadata column.
 */
import type {
  AliasableExpression,
  Expression,
  ExpressionBuilder,
  SqlBool,
} from "kysely";

import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { FTS_MATCH_OPERATOR } from "../../../interfaces/filters";
import type { PredicateCondition } from "../../../query-ast/predicate";
import { BILLABLE_UNITS_FILTER_COLUMNS } from "../dataModel";
import { QueryCompileError } from "../../../server/query-ast/errors";
import {
  endsWith,
  literal,
  position,
  startsWith,
  tuple,
  typedValue,
} from "../../../server/query-ast/extensions";
import {
  DATETIME_MAX_SECONDS,
  type ClickHouseDatabase,
} from "../../../server/query-ast/schema";
import type { FilterColumn } from "./viewQuerySteps";

/** The relation a billable-units query reads: the ledger as `b`. */
export type BillableUnitsDb = { b: ClickHouseDatabase["billable_events"] };

/** Builder of a query that reads the ledger as `b`. */
export type BillableUnitsBuilder = ExpressionBuilder<BillableUnitsDb, "b">;

/** A row value over `b`. */
type Read<T> = (eb: BillableUnitsBuilder) => AliasableExpression<T>;

/**
 * Dimensions of the view, keyed by name, in view order.
 * @internal
 */
export const BILLABLE_UNITS_DIMENSIONS = {
  unitType: { expression: (eb) => eb.ref("b.event_type") },
  environment: { expression: (eb) => eb.ref("b.environment") },
} satisfies Record<string, { expression: Read<string> }>;

/**
 * Measures of the view, keyed by name, as the row value the query
 * aggregates. `count` is `tuple(b.event_type, b.event_id)`: the view maps
 * both its aggregations to `uniq` (`aggregationOverrides` in `dataModel.ts`),
 * so it counts distinct units, not ledger rows.
 * @internal
 */
export const BILLABLE_UNITS_MEASURES = {
  count: {
    expression: (eb) => tuple(eb.ref("b.event_type"), eb.ref("b.event_id")),
  },
} satisfies Record<string, { expression: Read<unknown> }>;

/** The registry maps keyed by any string; a name outside them is `undefined`. */
const DIMENSIONS_BY_NAME: Readonly<
  Partial<Record<string, { expression: Read<string> }>>
> = BILLABLE_UNITS_DIMENSIONS;
const MEASURES_BY_NAME: Readonly<
  Partial<Record<string, { expression: Read<unknown> }>>
> = BILLABLE_UNITS_MEASURES;

/** The dimension `name`; the caller has checked the view declares it. */
export function billableUnitsDimension(name: string): Read<string> {
  const entry = Object.hasOwn(DIMENSIONS_BY_NAME, name)
    ? DIMENSIONS_BY_NAME[name]
    : undefined;
  if (!entry) {
    throw new QueryCompileError(
      `Dimension "${name}" has no entry in BILLABLE_UNITS_DIMENSIONS.`,
    );
  }
  return entry.expression;
}

/** The measure `name`; the caller has checked the view declares it. */
export function billableUnitsMeasure(name: string): Read<unknown> {
  const entry = Object.hasOwn(MEASURES_BY_NAME, name)
    ? MEASURES_BY_NAME[name]
    : undefined;
  if (!entry) {
    throw new QueryCompileError(
      `Measure "${name}" has no entry in BILLABLE_UNITS_MEASURES.`,
    );
  }
  return entry.expression;
}

/**
 * `condition` on `column` as one condition over `b`. Throws
 * `InvalidRequestError` for `metadata`; an agent filter reaching it is a bug
 * and throws `QueryCompileError`. The query builder rejects a filter type the
 * column does not take before this runs.
 */
export function billableUnitsFilterCondition(
  eb: BillableUnitsBuilder,
  column: FilterColumn,
  condition: PredicateCondition,
): Expression<SqlBool> {
  switch (column.kind) {
    case "agent":
      throw new QueryCompileError(
        "Agent filters compile only in the v2 observations view; classifyFilterColumn rejects them in other views.",
      );
    case "metadata":
      throw metadataFilterError(condition);
    case "time":
      return ingestedAtFilter(eb, condition);
    case "dimension":
      return dimensionFilter(
        eb,
        billableUnitsDimension(column.name)(eb),
        condition,
      );
  }
}

/**
 * A `null` or `datetime` condition on `b.ingested_at`, the latter through
 * {@link ingestedAtCondition}.
 */
function ingestedAtFilter(
  eb: BillableUnitsBuilder,
  condition: PredicateCondition,
): Expression<SqlBool> {
  if (condition.type === "null") {
    return nullCondition(eb, eb.ref("b.ingested_at"), condition);
  }
  if (condition.type === "datetime") {
    return ingestedAtCondition(eb, condition.op, new Date(condition.value));
  }
  throw noLoweringError(condition);
}

/**
 * A `null`, `stringOptions` or `string` condition on the dimension `value`,
 * with the string builder's SQL per operator: `value = {v}`,
 * `position(value, {v}) > 0`, `value in ({vs})`, `value is null`.
 */
function dimensionFilter(
  eb: BillableUnitsBuilder,
  value: Expression<string>,
  condition: PredicateCondition,
): Expression<SqlBool> {
  if (condition.type === "null") {
    return nullCondition(eb, value, condition);
  }
  if (condition.type === "stringOptions") {
    const list = eb.parens(
      typedValue<string>(condition.value, "Array(String)"),
    );
    return eb(value, condition.op === "any of" ? "in" : "not in", list);
  }
  if (condition.type === "string") {
    return stringCondition(eb, value, condition);
  }
  throw noLoweringError(condition);
}

/** `value is null` or `value is not null`. */
function nullCondition(
  eb: BillableUnitsBuilder,
  value: Expression<unknown>,
  condition: Extract<PredicateCondition, { type: "null" }>,
): Expression<SqlBool> {
  return eb(value, condition.op === "is null" ? "is" : "is not", null);
}

/**
 * `b.ingested_at op at` with the rows of the exact millisecond comparison.
 * The column holds whole seconds, and the compiler binds a `Date` against it
 * as `DateTime('UTC')` only in whole seconds, so with `s` = `at` in seconds:
 * - `>= at` and `> at` become `>= first`, the first whole second they keep:
 *   ⌈s⌉ and ⌊s⌋ + 1;
 * - `<= at` and `< at` become `<= last`, the last whole second they keep:
 *   ⌊s⌋ and ⌈s⌉ - 1.
 * A bound past the type's range (0 to `DATETIME_MAX_SECONDS`) is clamped
 * on the side that keeps every row (`>= 0`, `<= max`); on the side that
 * keeps none it becomes `> max` or `< 0`.
 */
export function ingestedAtCondition(
  eb: BillableUnitsBuilder,
  op: ">=" | ">" | "<=" | "<",
  at: Date,
): Expression<SqlBool> {
  const column = eb.ref("b.ingested_at");
  const s = at.getTime() / 1000;
  if (op === ">=" || op === ">") {
    const first = op === ">=" ? Math.ceil(s) : Math.floor(s) + 1;
    return first > DATETIME_MAX_SECONDS
      ? eb(column, ">", secondDate(DATETIME_MAX_SECONDS))
      : eb(column, ">=", secondDate(Math.max(first, 0)));
  }
  const last = op === "<=" ? Math.floor(s) : Math.ceil(s) - 1;
  return last < 0
    ? eb(column, "<", secondDate(0))
    : eb(column, "<=", secondDate(Math.min(last, DATETIME_MAX_SECONDS)));
}

/** The instant `seconds` after the unix epoch. */
function secondDate(seconds: number): Date {
  return new Date(seconds * 1000);
}

/** The ledger has no metadata column, so a `metadata` filter is rejected. */
function metadataFilterError(
  condition: PredicateCondition,
): InvalidRequestError {
  return new InvalidRequestError(
    `Invalid filter column ${condition.field.id} for billable units. Must be one of ${BILLABLE_UNITS_FILTER_COLUMNS.join(", ")}`,
  );
}

/** A filter type the column takes but the ledger has no lowering for. */
function noLoweringError(condition: PredicateCondition): QueryCompileError {
  return new QueryCompileError(
    `'${condition.type}' conditions on '${condition.field.id}' have no billable-units lowering.`,
  );
}

/** A `string` condition on `value`. `matches` needs a text index the ledger lacks. */
function stringCondition(
  eb: BillableUnitsBuilder,
  value: Expression<string>,
  condition: Extract<PredicateCondition, { type: "string" }>,
): Expression<SqlBool> {
  const bound = eb.val(condition.value);
  switch (condition.op) {
    case "=":
      return eb(value, "=", bound);
    case "contains":
      return eb(position(value, bound), ">", literal(0));
    case "does not contain":
      return eb(position(value, bound), "=", literal(0));
    case "starts with":
      return startsWith(value, bound);
    case "ends with":
      return endsWith(value, bound);
    case "is not empty":
      return eb.and([eb(value, "!=", literal("")), eb(value, "is not", null)]);
    case FTS_MATCH_OPERATOR:
      throw new InvalidRequestError(
        `Billable units can't be filtered with '${FTS_MATCH_OPERATOR}'.`,
      );
  }
}
