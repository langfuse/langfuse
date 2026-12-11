/**
 * Typed literals, bound values and casts.
 */
import {
  DynamicReferenceBuilder,
  ExpressionWrapper,
  ValueNode,
  type Expression,
  type SqlBool,
} from "kysely";
import { QueryCompileError } from "../errors";
import { TypedParam, assertValueType } from "../nodes";
import { convertDateToClickhouseDateTime } from "../../clickhouse/client";
import { type ChExpression, functionCall } from "./builders";

/**
 * A bound value with an explicit ClickHouse placeholder type.
 *
 * Input: the value in the wire form `type` parses, and the type:
 * `typedValue("1.5", "Decimal64(3)")`.
 *
 * Output: an expression that compiles to `{p1:Decimal64(3)}` with
 * `p1 = "1.5"`, whatever the compared column's registry type.
 *
 * Behavior: for a comparison whose other side has no registry type
 * (`latency`), or whose raw-SQL counterpart binds another type than the
 * registry (`DateTime64(3, 'UTC')` against a `DateTime64(6)` column).
 * Two equal values of one type share a placeholder.
 *
 * Errors: as an element of an IN list or tuple (`[typedValue(…)]`) the
 * compile throws, because one array bind has one type; pass one
 * `typedValue` over the whole array (`typedValue(["a"], "Array(String)")`).
 * `type` goes into the SQL text, so anything but a type name with optional
 * arguments (`String} or 1=1`) throws here, at the call.
 *
 * Edge cases: `value` is sent as is, without the `Date` conversion plain
 * binds get. Routing reads the inner value, so a typed `''` or short
 * metadata string still keeps `events_core`.
 */
export function typedValue<T>(value: unknown, type: string): ChExpression<T> {
  return new ExpressionWrapper(ValueNode.create(new TypedParam(value, type)));
}

/**
 * A `Date` bound as `{p:DateTime64(3, 'UTC')}` with its UTC wall-clock
 * string, as the string builder binds time bounds; ClickHouse compares it
 * exactly against the `DateTime64(6)` / `DateTime64(3)` columns. A
 * `DateTime('UTC')` column takes a plain whole-second `Date`, which the
 * compiler binds as the column's type.
 */
export const utcDateTime = (date: Date): ChExpression<Date> =>
  typedValue<Date>(
    convertDateToClickhouseDateTime(date),
    "DateTime64(3, 'UTC')",
  );

/** `never` when `T` is the wide type `Wide` rather than a literal type of it. */
type NotWide<T, Wide> = Wide extends T ? never : T;

/**
 * `true` for a string member of `T` that more than one value inhabits:
 * `string`, `` `x${string}` ``, `Uppercase<string>`, a branded string. A
 * mapped type over such a key is an index signature, which `{}` satisfies.
 */
type OpenString<T> = T extends string
  ? {} extends { [K in T]: 1 }
    ? true
    : never
  : never;

/** `never` unless every string member of `T` is one exact value. */
type ExactStrings<T> = [OpenString<T>] extends [never] ? T : never;

/**
 * A constant inlined into the SQL text rather than bound, so code-defined
 * constants (`level = 'ERROR'`, `span_id != ''`) render as literals.
 *
 * Only a value of a literal type compiles: `"ERROR"`, a `const`, an
 * `as const` array element, a union of literals such as `DateDiffUnit`.
 * Any other string type (`string`, a template literal type, a branded
 * string), `number` or `boolean` fails `tsc`; bind such a value instead. A
 * computed integer goes through {@link literalInt}. A string with a
 * backslash throws when compiled, as ClickHouse would read it as an escape.
 */
export function literal<T extends string | number | boolean | null>(
  value: T & ExactStrings<T> & NotWide<T, number> & NotWide<T, boolean>,
): ChExpression<T> {
  return new ExpressionWrapper(ValueNode.createImmediate(value));
}

/**
 * A computed integer inlined into the SQL text, for code such as
 * `PREFIX.length + 1` whose type widened to `number`. Throws
 * `QueryCompileError` unless `value` is a safe integer, so the text is
 * digits with an optional sign.
 */
export function literalInt(value: number): ChExpression<number> {
  if (!Number.isSafeInteger(value)) {
    throw new QueryCompileError(
      `literalInt expects a safe integer, got ${value}.`,
    );
  }
  return new ExpressionWrapper(ValueNode.createImmediate(value));
}

/**
 * The bare name `alias` (`aliasRef("name")` → `name`): a reference to an
 * alias that is not a schema column, such as a subquery's output
 * (`per_span.name` read as `name`), as an aliasable column reference node.
 * The name is not type-checked.
 */
export function aliasRef<T = unknown>(alias: string): ChExpression<T> {
  return new ExpressionWrapper(
    new DynamicReferenceBuilder(alias).toOperationNode(),
  );
}

/** ClickHouse `toBool(value)`: a condition, or a number (0 is false). */
export function toBool(
  value: Expression<SqlBool | number>,
): ChExpression<boolean> {
  return functionCall("toBool", [value]);
}

/** ClickHouse `toString(value)`. */
export function toStringValue(
  value: Expression<unknown>,
): ChExpression<string> {
  return functionCall("toString", [value]);
}

/** ClickHouse `toFloat64OrNull(value)`: NULL when `value` is not a number. */
export function toFloat64OrNull(
  value: Expression<string>,
): ChExpression<number | null> {
  return functionCall("toFloat64OrNull", [value]);
}

/** ClickHouse `toNullable(value)`. */
export function toNullable<T>(value: Expression<T>): ChExpression<T | null> {
  return functionCall("toNullable", [value]);
}

/**
 * ClickHouse `assumeNotNull(value)`: drops `Nullable` from the type. The
 * result for a NULL input is unspecified, so use it only where the value
 * can't be NULL.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function assumeNotNull<T>(value: Expression<T | null>): ChExpression<T> {
  return functionCall("assumeNotNull", [value]);
}

/**
 * ClickHouse `CAST(value, 'type')`, the same expression as
 * `CAST(value AS type)`: `cast<number[] | string[]>(scores,
 * "Variant(Array(Float64), Array(String))")`. Not Kysely's `eb.cast`, which
 * takes only SQL-standard type names.
 *
 * - `type`: a code constant, never user input, inlined as a quoted literal.
 *   The check at the call is by character only: a name, then parentheses
 *   holding names, integers, commas, spaces and quoted words
 *   (`DateTime64(3, 'UTC')`). It throws on `String} or 1=1`, but also on
 *   valid types with `=` arguments (`Enum8('a' = 1)`,
 *   `JSON(max_dynamic_paths=10)`) and any type containing `identifier`. It
 *   does not balance parentheses or know type names: ClickHouse rejects
 *   `Array(()` or `Flaot64` when it runs the query.
 * - `T`: the caller's claim about the result, not checked against `type`;
 *   without it the result is `unknown`.
 * - A bound value compared against the result has no registry type to
 *   borrow: pass it as `typedValue(…)`.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function cast<T = unknown>(
  value: Expression<unknown>,
  type: string,
): ChExpression<T> {
  assertValueType(type);
  return functionCall("CAST", [value, ValueNode.createImmediate(type)]);
}

/**
 * A typed NULL: `CAST(NULL, 'Nullable(Int64)')`, the same expression as
 * `CAST(NULL AS Nullable(Int64))`.
 */
export function typedNull(type: "Nullable(Int64)"): ChExpression<null> {
  return cast<null>(literal(null), type);
}

/** ClickHouse `toFloat64(value)`. */
export function toFloat64(value: Expression<unknown>): ChExpression<number> {
  return functionCall("toFloat64", [value]);
}
