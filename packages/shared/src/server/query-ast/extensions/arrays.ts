/**
 * Array functions.
 */
import { type Expression, type SqlBool } from "kysely";
import { type ChExpression, functionCall, indexNode } from "./builders";

/** ClickHouse `indexOf(array, element)`: 1-based position, 0 when absent. */
export function indexOf<T>(
  array: Expression<T[]>,
  element: Expression<T>,
): ChExpression<number> {
  return functionCall("indexOf", [array, element]);
}

/**
 * ClickHouse array subscript `array[index]`, `index` 1-based. Index 0 or
 * past the end yields the element type's default (`0`, `''`), not an error.
 */
export function arrayElement<T>(
  array: Expression<T[]>,
  index: Expression<number>,
): ChExpression<T> {
  return indexNode(array, index);
}

/**
 * ClickHouse `array(a, b, …)`: an array of the elements, e.g. of code
 * constants as `array(literal("a"), literal("b"))`, which renders inline
 * where a bound JS array would become one `Array(…)` parameter. Literal
 * elements infer their literal union, so compare against a column through
 * `array<string>(…)`: `has(array<string>(literal("a")), eb.ref("e.col"))`.
 */
export function array<T>(...elements: Expression<T>[]): ChExpression<T[]> {
  return functionCall("array", elements);
}

/** ClickHouse `length(array)`. */
export function arrayLength(
  array: Expression<unknown[]>,
): ChExpression<number> {
  return functionCall("length", [array]);
}

/** ClickHouse `arrayConcat(a, b, …)`: the elements of each array in turn. */
export function arrayConcat<T>(
  ...arrays: Expression<T[]>[]
): ChExpression<T[]> {
  return functionCall("arrayConcat", arrays);
}

/** ClickHouse `arraySort(array)`: the elements in ascending order. */
export function arraySort<T>(array: Expression<T[]>): ChExpression<T[]> {
  return functionCall("arraySort", [array]);
}

/** ClickHouse `notEmpty(value)`: a non-empty array or string. */
export function notEmpty(
  value: Expression<unknown[] | string | null>,
): ChExpression<SqlBool> {
  return functionCall("notEmpty", [value]);
}

/** ClickHouse `empty(array)`. */
export function empty(array: Expression<unknown[]>): ChExpression<SqlBool> {
  return functionCall("empty", [array]);
}

/**
 * ClickHouse `has(array, element)`. `T` comes from `array` alone, so an
 * element of a wider type (a plain `string` against a branded entry array)
 * does not type-check; a nullable element does, as ClickHouse accepts it.
 */
export function has<T>(
  array: Expression<T[]>,
  element: Expression<NoInfer<T> | null>,
): ChExpression<SqlBool> {
  return functionCall("has", [array, element]);
}

/**
 * ClickHouse `hasAny(a, b)`: the arrays share an element. `T` comes from `a`
 * alone, as in {@link has}, so a branded array is checked only as `a`.
 */
export function hasAny<T>(
  a: Expression<T[]>,
  b: Expression<(NoInfer<T> | null)[]>,
): ChExpression<SqlBool> {
  return functionCall("hasAny", [a, b]);
}

/**
 * ClickHouse `hasAll(set, subset)`: every element of `subset` is in `set`.
 * `T` comes from `set` alone, as in {@link has}.
 */
export function hasAll<T>(
  set: Expression<T[]>,
  subset: Expression<(NoInfer<T> | null)[]>,
): ChExpression<SqlBool> {
  return functionCall("hasAll", [set, subset]);
}

/** ClickHouse `arrayDistinct(array)`. */
export function arrayDistinct<T>(array: Expression<T[]>): ChExpression<T[]> {
  return functionCall("arrayDistinct", [array]);
}

/**
 * ClickHouse `arrayEnumerateUniq(array)`: per element, how often it has
 * occurred so far, so `1` marks each value's first occurrence
 * (`['a','b','a']` → `[1,1,2]`).
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function arrayEnumerateUniq(
  array: Expression<unknown[]>,
): ChExpression<number[]> {
  return functionCall("arrayEnumerateUniq", [array]);
}

/** ClickHouse `arraySlice(array, offset, length)`, `offset` 1-based. */
export function arraySlice<T>(
  array: Expression<T[]>,
  offset: Expression<number>,
  length: Expression<number>,
): ChExpression<T[]> {
  return functionCall("arraySlice", [array, offset, length]);
}

/** ClickHouse `arraySum(array)`. */
export function arraySum(array: Expression<number[]>): ChExpression<number> {
  return functionCall("arraySum", [array]);
}

/** ClickHouse `flatten(arrays)`: the elements of every inner array, in order. */
export function flatten<T>(arrays: Expression<T[][]>): ChExpression<T[]> {
  return functionCall("flatten", [arrays]);
}

/** ClickHouse `countEqual(array, value)`: how often `value` occurs in `array`. */
export function countEqual<T>(
  array: Expression<T[]>,
  value: Expression<T>,
): ChExpression<number> {
  return functionCall("countEqual", [array, value]);
}

/**
 * ClickHouse `arrayJoin(array)` in a select list: one row per element, the
 * element as the value. Distinct from the ARRAY JOIN clause
 * (`arrayJoin`).
 */
export function arrayJoinElements<T>(array: Expression<T[]>): ChExpression<T> {
  return functionCall("arrayJoin", [array]);
}

/**
 * ClickHouse `arrayReverse(array)`: the array in reverse order, e.g.
 * `arrayReverse(e.tags)`.
 *
 * @knipignore Part of the query compiler's helper surface for repository reads.
 */
export function arrayReverse<T>(array: Expression<T[]>): ChExpression<T[]> {
  return functionCall("arrayReverse", [array]);
}
