/**
 * String functions, full-text tokens and hashing.
 */
import { ValueNode, type Expression, type SqlBool } from "kysely";
import { QueryCompileError } from "../errors";
import { type ChExpression, functionCall } from "./builders";

/** ClickHouse `concat(a, b, …)`. */
export function concat(...values: Expression<string>[]): ChExpression<string>;

/** ClickHouse `concat(a, b, …)` over a nullable string: NULL if one is NULL. */
export function concat(
  ...values: Expression<string | null>[]
): ChExpression<string | null>;

export function concat(
  ...values: Expression<string | null>[]
): ChExpression<string | null> {
  return functionCall("concat", values);
}

/**
 * ClickHouse `startsWith(haystack, prefix)`; NULL for a NULL haystack. A
 * string prefix is bound; pass `literal(...)` for a code constant so it is
 * inlined.
 */
export function startsWith(
  haystack: Expression<string | null>,
  prefix: string | Expression<string>,
): ChExpression<SqlBool> {
  return functionCall("startsWith", [
    haystack,
    typeof prefix === "string" ? ValueNode.create(prefix) : prefix,
  ]);
}

/**
 * ClickHouse `position(haystack, needle)`: 1-based, 0 when absent, NULL for
 * a NULL haystack.
 */
export function position<S extends string | null>(
  haystack: Expression<S>,
  needle: Expression<string>,
): ChExpression<number | Extract<S, null>> {
  return functionCall("position", [haystack, needle]);
}

/** ClickHouse `positionCaseInsensitive(haystack, needle)`. */
export function positionCaseInsensitive(
  haystack: Expression<string>,
  needle: Expression<string>,
): ChExpression<number> {
  return functionCall("positionCaseInsensitive", [haystack, needle]);
}

/** ClickHouse `endsWith(haystack, suffix)`; NULL for a NULL haystack. */
export function endsWith(
  haystack: Expression<string | null>,
  suffix: Expression<string>,
): ChExpression<SqlBool> {
  return functionCall("endsWith", [haystack, suffix]);
}

/** ClickHouse `lower(value)`: lowercases ASCII letters only. */
export function lower(value: Expression<string>): ChExpression<string> {
  return functionCall("lower", [value]);
}

/** ClickHouse `lowerUTF8(value)`: lowercases every UTF-8 letter. */
export function lowerUTF8<T extends string | null>(
  value: Expression<T>,
): ChExpression<T> {
  return functionCall("lowerUTF8", [value]);
}

/** ClickHouse `tokens(text)`: the words of `text`, split on non-alphanumerics. */
export function tokens(text: Expression<string>): ChExpression<string[]> {
  return functionCall("tokens", [text]);
}

/**
 * ClickHouse `hasAllTokens(text, tokens)`: `text` (a string or an array of
 * strings) contains every token. A text skip index on `text` can prune with it.
 */
export function hasAllTokens(
  text: Expression<string | string[]>,
  searchTokens: Expression<string[]>,
): ChExpression<SqlBool> {
  return functionCall("hasAllTokens", [text, searchTokens]);
}

/**
 * ClickHouse `leftUTF8(expression, length)`. The length is inlined as an
 * integer literal; it must be a positive integer.
 */
export function leftUTF8(
  expression: Expression<string>,
  length: number,
): ChExpression<string> {
  if (!Number.isInteger(length) || length < 1) {
    throw new QueryCompileError(
      `leftUTF8 length must be a positive integer, got ${length}.`,
    );
  }
  return functionCall("leftUTF8", [
    expression,
    ValueNode.createImmediate(length),
  ]);
}

/** ClickHouse `length(expression)`: byte length of a String. */
export function byteLength(
  expression: Expression<string>,
): ChExpression<number> {
  return functionCall("length", [expression]);
}

/** ClickHouse `lengthUTF8(expression)`: length of a String in code points. */
export function lengthUTF8(
  expression: Expression<string>,
): ChExpression<number> {
  return functionCall("lengthUTF8", [expression]);
}

/** ClickHouse `xxHash32(expression)`. */
export function xxHash32(expression: Expression<string>): ChExpression<number> {
  return functionCall("xxHash32", [expression]);
}

/** Uppercase hex preserves byte order for comparisons without exposing binary data. */
export function sha256Hex(
  expression: Expression<string>,
): ChExpression<string> {
  return functionCall("hex", [functionCall("SHA256", [expression])]);
}

/**
 * ClickHouse `cityHash64(first, ...rest)`: one UInt64 hash over all
 * arguments, e.g. a seeded sampling order `cityHash64(trace_id, {seed})`.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function cityHash64(
  first: Expression<unknown>,
  ...rest: Expression<unknown>[]
): ChExpression<number> {
  return functionCall("cityHash64", [first, ...rest]);
}
