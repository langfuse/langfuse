/**
 * Aggregate functions, their `-If` combinators and parametric aggregates.
 */
import {
  ExpressionWrapper,
  IdentifierNode,
  ValueNode,
  type AggregateFunctionBuilder,
  type Expression,
  type ExpressionBuilder,
  type SqlBool,
} from "kysely";
import { ParametricAggregateNode, asOperationNode } from "../nodes";
import { QueryCompileError } from "../errors";
import { type ChExpression, binaryOperation, aggregate } from "./builders";
import { literal } from "./values";

/** ClickHouse `uniq(value)`, an approximate distinct count. */
export function uniq(value: Expression<unknown>): ChExpression<number> {
  return aggregate("uniq", [value]);
}

/**
 * ClickHouse `uniqCombined(value)`, an approximate distinct count with a
 * fixed-size state, more accurate than `uniq` and exact for small counts.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function uniqCombined(value: Expression<unknown>): ChExpression<number> {
  return aggregate("uniqCombined", [value]);
}

/** ClickHouse `count()`. Kysely's `eb.fn.countAll()` renders `count(*)`. */
export function count(): ChExpression<number> {
  return aggregate("count", []);
}

/**
 * ClickHouse `medianExact(expression)`. NULL when every value is NULL; over
 * no rows a float median is NaN, which JSON sends as `null`.
 */
export function medianExact(
  expression: Expression<number | null>,
): ChExpression<number | null> {
  return aggregate("medianExact", [expression]);
}

/** ClickHouse `any(value)`: some value of the group. */
export function anyValue<T>(value: Expression<T>): ChExpression<T> {
  return aggregate("any", [value]);
}

/**
 * ClickHouse `ROW_NUMBER()` as a window aggregate, for `.over(...)`: the
 * 1-based position of the row in its window partition.
 */
export function rowNumber<DB, TB extends keyof DB>(
  eb: ExpressionBuilder<DB, TB>,
): AggregateFunctionBuilder<DB, TB, number> {
  return eb.fn.agg<number>("ROW_NUMBER");
}

/** ClickHouse `anyIf(value, condition)`: some value among the matching rows. */
export function anyIf<T>(
  value: Expression<T>,
  condition: Expression<SqlBool>,
): ChExpression<T> {
  return aggregate("anyIf", [value, condition]);
}

/** ClickHouse `argMax(value, by)`: `value` of the row with the largest `by`. */
export function argMax<T>(
  value: Expression<T>,
  by: Expression<unknown>,
): ChExpression<T> {
  return aggregate("argMax", [value, by]);
}

/** ClickHouse `countIf(condition)`. */
export function countIf(condition: Expression<SqlBool>): ChExpression<number> {
  return aggregate("countIf", [condition]);
}

/** ClickHouse `uniqIf(value, condition)`, an approximate distinct count. */
export function uniqIf(
  value: Expression<unknown>,
  condition: Expression<SqlBool>,
): ChExpression<number> {
  return aggregate("uniqIf", [value, condition]);
}

/**
 * ClickHouse `uniqCombinedIf(value, condition)`, see {@link uniqCombined}.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function uniqCombinedIf(
  value: Expression<unknown>,
  condition: Expression<SqlBool>,
): ChExpression<number> {
  return aggregate("uniqCombinedIf", [value, condition]);
}

/**
 * ClickHouse `avgIf(value, condition)`: NULL when no row matches (NaN, which
 * the JSON output sends as `null`) or every matching value is NULL.
 */
export function avgIf(
  value: Expression<number | null>,
  condition: Expression<SqlBool>,
): ChExpression<number | null> {
  return aggregate("avgIf", [value, condition]);
}

/** ClickHouse `minIf(value, condition)`: the smallest value among the matching rows. */
export function minIf<T>(
  value: Expression<T>,
  condition: Expression<SqlBool>,
): ChExpression<T> {
  return aggregate("minIf", [value, condition]);
}

/** ClickHouse `maxIf(value, condition)`: the largest value among the matching rows. */
export function maxIf<T>(
  value: Expression<T>,
  condition: Expression<SqlBool>,
): ChExpression<T> {
  return aggregate("maxIf", [value, condition]);
}

/**
 * ClickHouse `sumIf(value, condition)`: the sum over the matching rows, NULL
 * for a `Nullable` `value` when no row matches.
 */
export function sumIf<T extends number | null>(
  value: Expression<T>,
  condition: Expression<SqlBool>,
): ChExpression<T> {
  return aggregate("sumIf", [value, condition]);
}

/** ClickHouse `sumMapIf(map, condition)`: per-key sums over the matching rows. */
export function sumMapIf<V>(
  map: Expression<Record<string, V>>,
  condition: Expression<SqlBool>,
): ChExpression<Record<string, V>> {
  return aggregate("sumMapIf", [map, condition]);
}

/** ClickHouse `groupArray(value)`. */
export function groupArray<T>(value: Expression<T>): ChExpression<T[]> {
  return aggregate("groupArray", [value]);
}

/** ClickHouse `groupArrayIf(value, condition)`. */
export function groupArrayIf<T>(
  value: Expression<T>,
  condition: Expression<SqlBool>,
): ChExpression<T[]> {
  return aggregate("groupArrayIf", [value, condition]);
}

/** ClickHouse `groupUniqArray(value)`. */
export function groupUniqArray<T>(value: Expression<T>): ChExpression<T[]> {
  return aggregate("groupUniqArray", [value]);
}

/** ClickHouse `groupUniqArrayIf(value, condition)`. */
export function groupUniqArrayIf<T>(
  value: Expression<T>,
  condition: Expression<SqlBool>,
): ChExpression<T[]> {
  return aggregate("groupUniqArrayIf", [value, condition]);
}

/** ClickHouse `groupUniqArrayArray(array)`: the distinct elements of all arrays. */
export function groupUniqArrayArray<T>(
  array: Expression<T[]>,
): ChExpression<T[]> {
  return aggregate("groupUniqArrayArray", [array]);
}

/** ClickHouse `groupUniqArrayArrayIf(array, condition)`. */
export function groupUniqArrayArrayIf<T>(
  array: Expression<T[]>,
  condition: Expression<SqlBool>,
): ChExpression<T[]> {
  return aggregate("groupUniqArrayArrayIf", [array, condition]);
}

/**
 * ClickHouse `sum(value)`, NULL for a `Nullable` `value` when every value is
 * NULL. Kysely's `eb.fn.sum` types the result `string | number | bigint`.
 */
export function sum<T extends number | null>(
  value: Expression<T>,
): ChExpression<T> {
  return aggregate("sum", [value]);
}

/** ClickHouse `sumMap(map)`: per-key sums over the group. */
export function sumMap<V>(
  map: Expression<Record<string, V>>,
): ChExpression<Record<string, V>> {
  return aggregate("sumMap", [map]);
}

/** Aggregates a dashboard measure template may apply to a row value. */
export type TemplateAggregate = "any" | "count" | "sum" | "sumMap";

/** Result type of `fn(value)`: `count` and `sum` give a number, `any` and `sumMap` keep `T`. */
export type TemplateAggregateResult<F extends TemplateAggregate, T> = F extends
  | "count"
  | "sum"
  ? number
  : T;

/** `fn(value)` for a {@link TemplateAggregate}. */
export function templateAggregate<F extends TemplateAggregate, T>(
  fn: F,
  value: Expression<T>,
): ChExpression<TemplateAggregateResult<F, T>> {
  return aggregate(fn, [value]);
}

/**
 * `fn(parameters)(value)` with the parameters inlined, as ClickHouse requires
 * them to be constants.
 */
function parametricAggregate<T>(
  fn: string,
  parameters: ReadonlyArray<number>,
  value: Expression<unknown>,
): ChExpression<T> {
  return new ExpressionWrapper(
    asOperationNode(
      ParametricAggregateNode.create(
        IdentifierNode.create(fn),
        parameters.map((parameter) => ValueNode.createImmediate(parameter)),
        [value.toOperationNode()],
      ),
    ),
  );
}

/**
 * ClickHouse `quantile(level)(value)`, an approximate quantile. `level` is
 * inlined and must be in [0, 1]. Over no rows it is NaN, which JSON sends
 * as `null`.
 */
export function quantile(
  level: number,
  value: Expression<unknown>,
): ChExpression<number | null> {
  if (!(level >= 0 && level <= 1)) {
    throw new QueryCompileError(
      `quantile level must be in [0, 1], got ${level}.`,
    );
  }
  return parametricAggregate("quantile", [level], value);
}

/**
 * ClickHouse `histogram(bins)(value)`: up to `bins` adaptive buckets of a
 * Float64 value, as an array of `(lower, upper, height)` tuples. `bins` is
 * inlined and must be a positive integer.
 */
export function histogram(
  bins: number,
  value: Expression<number>,
): ChExpression<Array<[number, number, number]>> {
  if (!Number.isInteger(bins) || bins < 1) {
    throw new QueryCompileError(
      `histogram bins must be a positive integer, got ${bins}.`,
    );
  }
  return parametricAggregate("histogram", [bins], value);
}

/** `expression != ''`, with the empty string inlined rather than bound. */
function nonEmpty(expression: Expression<string>): ChExpression<SqlBool> {
  return binaryOperation(expression, "!=", literal(""));
}

/** ClickHouse `argMaxIf(value, by, condition)`. */
export function argMaxIf<T>(
  value: Expression<T>,
  by: Expression<unknown>,
  condition: Expression<SqlBool>,
): ChExpression<T> {
  return aggregate("argMaxIf", [value, by, condition]);
}

/**
 * The latest non-empty `value` by `by` across the group:
 * `argMaxIf(value, by, value != '')`.
 */
export function latestNonEmpty(
  value: Expression<string>,
  by: Expression<unknown>,
): ChExpression<string> {
  return argMaxIf(value, by, nonEmpty(value));
}
