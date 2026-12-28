/**
 * Date and time functions, intervals, and time-range predicates.
 */
import {
  ValueNode,
  type Expression,
  type ExpressionBuilder,
  type SelectQueryBuilder,
  type StringReference,
} from "kysely";
import { type TimeWindow } from "../../../query-ast/timeWindow";
import { QueryCompileError } from "../errors";
import {
  type OperationNodeSource,
  type ChExpression,
  binaryOperation,
  functionCall,
} from "./builders";
import { literal } from "./values";

type DateDiffUnit = "millisecond" | "second" | "minute" | "hour" | "day";

/** ClickHouse `dateDiff(unit, start, end)`, NULL when either date is NULL. */
export function dateDiff<S, E>(
  unit: DateDiffUnit,
  start: Expression<S>,
  end: Expression<E>,
): ChExpression<number | Extract<S | E, null>> {
  // ClickHouse requires the unit to be a constant, so it is inlined rather
  // than bound. `DateDiffUnit` keeps it to known keywords.
  return functionCall("dateDiff", [literal(unit), start, end]);
}

/**
 * ClickHouse `formatDateTime(value, format)`. Pass the format as
 * `literal(...)`: ClickHouse requires a constant.
 */
export function formatDateTime(
  value: Expression<Date>,
  format: Expression<string>,
): ChExpression<string> {
  return functionCall("formatDateTime", [value, format]);
}

function dateArg(value: Expression<Date> | Date): OperationNodeSource {
  return value instanceof Date ? ValueNode.create(value) : value;
}

/** ClickHouse `toDate(value)`; a JS `Date` is bound. */
export function toDate(value: Expression<Date> | Date): ChExpression<Date> {
  return functionCall("toDate", [dateArg(value)]);
}

/** ClickHouse `toStartOfMinute(value)`; a JS `Date` is bound. */
export function toStartOfMinute(
  value: Expression<Date> | Date,
): ChExpression<Date> {
  return functionCall("toStartOfMinute", [dateArg(value)]);
}

/** ClickHouse `toStartOfHour(value)`; a JS `Date` is bound. */
export function toStartOfHour(
  value: Expression<Date> | Date,
): ChExpression<Date> {
  return functionCall("toStartOfHour", [dateArg(value)]);
}

/** ClickHouse `toMonday(value)`, the Monday of its week; a JS `Date` is bound. */
export function toMonday(value: Expression<Date> | Date): ChExpression<Date> {
  return functionCall("toMonday", [dateArg(value)]);
}

/** ClickHouse `toStartOfMonth(value)`; a JS `Date` is bound. */
export function toStartOfMonth(
  value: Expression<Date> | Date,
): ChExpression<Date> {
  return functionCall("toStartOfMonth", [dateArg(value)]);
}

/**
 * ClickHouse `toUnixTimestamp64Milli(value)`: milliseconds since the epoch.
 * `value` must be a `DateTime64` column; ClickHouse rejects `DateTime` and
 * `Date`, which the registry also types as `Date`. The `Int64` result arrives
 * as a JS `number`.
 */
export function toUnixTimestamp64Milli(
  value: Expression<Date>,
): ChExpression<number> {
  return functionCall("toUnixTimestamp64Milli", [value]);
}

/** Units of {@link interval}, by the ClickHouse function that builds one. */
const INTERVAL_FUNCTIONS = {
  minute: "toIntervalMinute",
  hour: "toIntervalHour",
  day: "toIntervalDay",
  week: "toIntervalWeek",
  month: "toIntervalMonth",
} as const;

/** A unit {@link interval} takes: `minute`, `hour`, `day`, `week` or `month`. */
export type IntervalUnit = keyof typeof INTERVAL_FUNCTIONS;

/** A ClickHouse `Interval` value, as {@link interval} builds it. */
export type IntervalValue = {
  readonly interval: IntervalUnit;
};

/**
 * `count` `unit`s: `interval(5, "minute")` → `toIntervalMinute(5)`, which
 * ClickHouse reads as `INTERVAL 5 MINUTE`. `count` is inlined and must be a
 * positive integer.
 */
export function interval(
  count: number,
  unit: IntervalUnit,
): ChExpression<IntervalValue> {
  if (!Number.isInteger(count) || count < 1) {
    throw new QueryCompileError(
      `interval count must be a positive integer, got ${count}.`,
    );
  }
  return functionCall(INTERVAL_FUNCTIONS[unit], [
    ValueNode.createImmediate(count),
  ]);
}

/**
 * `value - step`: the time `step` earlier, as ClickHouse computes it
 * (`{p:DateTime64(3)} - toIntervalHour(1)`); a JS `Date` is bound. Chain
 * calls for several steps.
 */
export function minusInterval(
  value: Expression<Date> | Date,
  step: Expression<IntervalValue>,
): ChExpression<Date> {
  return binaryOperation(dateArg(value), "-", step);
}

/**
 * ClickHouse `toStartOfInterval(value, step)`, the start of the `step`-long
 * bucket `value` falls in. A JS `Date` binds as `DateTime64(3)`, not as the
 * type of the column it is bucketed beside; to bind another type, pass
 * `typedValue(...)`.
 */
export function toStartOfInterval(
  value: Expression<Date> | Date,
  step: Expression<IntervalValue>,
): ChExpression<Date> {
  return functionCall("toStartOfInterval", [dateArg(value), step]);
}

/**
 * A date expression of the calling query, normally a column, built from its
 * expression builder: `(eb) => eb.ref("e.start_time")` or
 * `column("e.start_time")`. A column of another type (`e.name`) or another
 * relation does not type-check. Any other `Date` expression does, including
 * an aggregate, which ClickHouse rejects in `WHERE`.
 */
type DateColumn<DB, TB extends keyof DB> = (
  eb: ExpressionBuilder<DB, TB>,
) => Expression<Date | null>;

/**
 * How a range treats `to`: `"exclusive"` (`< to`, the default) or
 * `"inclusive"` (`<= to`). Prefer the default: with `"inclusive"`, a row at
 * exactly `to` falls in this window and in the next one starting at `to`, so
 * adjacent windows count it twice. Use it only to keep the result of an
 * existing read that already ends with `<= to`.
 */
type RangeEndOption = { end?: "exclusive" | "inclusive" };

/**
 * `ref` as a column callback for `$call` helpers: `column("e.start_time")` is
 * `(eb) => eb.ref("e.start_time")`, checked against the calling query.
 */
export function column<
  DB,
  TB extends keyof DB,
  R extends StringReference<DB, TB>,
>(ref: R) {
  return (eb: ExpressionBuilder<DB, TB>) => eb.ref(ref);
}

/**
 * Keeps rows whose `column` lies in `window`, as a `$call` step:
 * `qb.$call(within(column("e.start_time"), window))` →
 *
 *     and e.start_time >= {from} and e.start_time < {to}
 *
 * Half-open, so adjacent windows never share a row; `{ end: "inclusive" }`
 * emits `<= {to}` and is discouraged ({@link RangeEndOption}). The binds take the column's type when `column` is one.
 * A `DateTime` column (whole seconds, as `billable_events.ingested_at`) needs
 * a window on whole seconds: the compiler throws `QueryCompileError` for any
 * other. A read with only a lower bound writes `.where(col, ">=", from)`
 * by hand.
 */
export function within<DB, TB extends keyof DB>(
  column: DateColumn<DB, TB>,
  window: TimeWindow,
  { end = "exclusive" }: RangeEndOption = {},
) {
  return <O>(
    qb: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<DB, TB, O> =>
    // Two `where` calls, so each bound is its own conjunct.
    qb
      .where((eb) => eb(column(eb), ">=", window.from))
      .where((eb) =>
        eb(column(eb), end === "inclusive" ? "<=" : "<", window.to),
      );
}
