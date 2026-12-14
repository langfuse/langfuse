/**
 * Conditional and NULL-handling functions.
 */
import { type Expression, type SqlBool } from "kysely";
import { type ChExpression, functionCall } from "./builders";
import { literal } from "./values";

/** ClickHouse `if(condition, then, otherwise)`. */
export function ifElse<A, B>(
  condition: Expression<SqlBool>,
  then: Expression<A>,
  otherwise: Expression<B>,
): ChExpression<A | B> {
  return functionCall("if", [condition, then, otherwise]);
}

/** ClickHouse `multiIf(c1, v1, c2, v2, …, otherwise)`. */
export function multiIf<T>(
  branches: ReadonlyArray<readonly [Expression<SqlBool>, Expression<T>]>,
  otherwise: Expression<T>,
): ChExpression<T> {
  return functionCall("multiIf", [...branches.flat(), otherwise]);
}

/** ClickHouse `nullIf(value, other)`. */
export function nullIf<T>(
  value: Expression<T>,
  other: Expression<T>,
): ChExpression<T | null> {
  return functionCall("nullIf", [value, other]);
}

/**
 * ClickHouse `nullIf(value, '')`: an empty string reads as NULL. The `''` is
 * inlined, as in the dashboard views' SQL strings.
 */
export function nullIfEmpty(
  value: Expression<string | null>,
): ChExpression<string | null> {
  return nullIf(value, literal(""));
}

/** ClickHouse `ifNull(value, fallback)`. */
export function ifNull<T>(
  value: Expression<T | null>,
  fallback: Expression<T>,
): ChExpression<T> {
  return functionCall("ifNull", [value, fallback]);
}

/** ClickHouse `isNull(value)`. */
export function isNull(value: Expression<unknown>): ChExpression<SqlBool> {
  return functionCall("isNull", [value]);
}

/** ClickHouse `greatest(a, b, …)`. */
export function greatest<T>(...values: Expression<T>[]): ChExpression<T> {
  return functionCall("greatest", values);
}
