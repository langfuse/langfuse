/**
 * Higher-order array and map functions that take a lambda.
 */
import {
  ColumnNode,
  ExpressionWrapper,
  TupleNode,
  type Expression,
  type OperationNode,
  type SqlBool,
} from "kysely";
import { QueryCompileError } from "../errors";
import { type ClickHouseDatabase } from "../schema";
import { type ChExpression, binaryOperation, functionCall } from "./builders";

/**
 * ClickHouse `mapExists((k, v) -> predicate, map)`. `predicate` receives the
 * key and value lambda parameters: `k`, `v` at the top level, `k1`, `v1`, …
 * inside nested lambdas.
 */
export function mapExists<V>(
  predicate: (
    key: Expression<string>,
    value: Expression<V>,
  ) => Expression<SqlBool>,
  map: Expression<Record<string, V>>,
): ChExpression<SqlBool> {
  return functionCall("mapExists", [lambda(["k", "v"], predicate), map]);
}

/**
 * ClickHouse `mapFilter(x -> predicate, map)`: the entries `predicate` keeps.
 * `predicate` receives the entry, a `(key, value)` tuple named like
 * {@link arrayExists} names its parameter; read its parts with
 * `tupleElement(entry, "1")` / `"2"`.
 */
export function mapFilter<V>(
  predicate: (entry: Expression<unknown>) => Expression<SqlBool>,
  map: Expression<Record<string, V>>,
): ChExpression<Record<string, V>> {
  return functionCall("mapFilter", [lambda(["x"], predicate), map]);
}

/**
 * ClickHouse `arrayExists(x -> predicate, array)` for `arrayExists(p, [a])`,
 * or `arrayExists((x, y) -> predicate, a, b)` for `arrayExists(p, [a, b])`.
 * `predicate` receives one lambda parameter per array, the elements at the
 * same position, named as {@link LambdaOptions} says. ClickHouse throws when
 * the arrays differ in length.
 */
export function arrayExists<A extends LambdaArrays>(
  predicate: (...elements: LambdaParams<A>) => Expression<SqlBool>,
  arrays: LambdaArrayArgs<A>,
  options?: LambdaOptions<A>,
): ChExpression<SqlBool>;

export function arrayExists(
  predicate: LambdaBody<SqlBool>,
  arrays: readonly Expression<unknown[]>[],
  options: { params?: readonly string[] } = {},
): ChExpression<SqlBool> {
  return lambdaCall("arrayExists", predicate, arrays, options.params, "x");
}

/**
 * ClickHouse `arrayFilter(x -> predicate, array)` for `arrayFilter(p, [a])`,
 * or `arrayFilter((x, y) -> predicate, a, b)` for `arrayFilter(p, [a, b])`:
 * the elements of the first array where `predicate` holds. `predicate`
 * receives its parameters as in {@link arrayExists}. Keeps the first
 * occurrence of each value of `a`:
 *
 *     arrayFilter((x, y) -> y = 1, a, arrayEnumerateUniq(a))
 */
export function arrayFilter<A extends LambdaArrays>(
  predicate: (...elements: LambdaParams<A>) => Expression<SqlBool>,
  arrays: LambdaArrayArgs<A>,
  options?: LambdaOptions<A>,
): ChExpression<A[0][]>;

export function arrayFilter(
  predicate: LambdaBody<SqlBool>,
  arrays: readonly Expression<unknown[]>[],
  options: { params?: readonly string[] } = {},
): ChExpression<unknown[]> {
  return lambdaCall("arrayFilter", predicate, arrays, options.params, "x");
}

/** ClickHouse `arrayEnumerate(array)`: `[1, 2, …, length(array)]`. */
function arrayEnumerate(array: Expression<unknown[]>): ChExpression<number[]> {
  return functionCall("arrayEnumerate", [array]);
}

/**
 * ClickHouse `arrayExists((v, i) -> predicate, array, arrayEnumerate(array))`:
 * `predicate` receives each element and its 1-based index, `v`, `i` at the
 * top level and `v1`, `i1`, … inside nested lambdas.
 */
export function arrayExistsWithIndex<T>(
  predicate: (
    element: Expression<T>,
    index: Expression<number>,
  ) => Expression<SqlBool>,
  array: Expression<T[]>,
): ChExpression<SqlBool> {
  return functionCall("arrayExists", [
    lambda(["v", "i"], predicate),
    array,
    arrayEnumerate(array),
  ]);
}

/**
 * ClickHouse `arrayFirstIndex(x -> predicate, array)`: the 1-based index of
 * the first element `predicate` keeps, 0 when none does. `predicate`
 * receives the lambda parameter named like {@link arrayExists} names its own.
 */
export function arrayFirstIndex<T>(
  predicate: (element: Expression<T>) => Expression<SqlBool>,
  array: Expression<T[]>,
): ChExpression<number> {
  return functionCall("arrayFirstIndex", [lambda(["x"], predicate), array]);
}

// Nesting depth of lambda bodies under construction. Each nesting level
// names its lambda parameter differently, so an inner lambda never shadows
// an outer one. Zero outside any lambda.
// Module state is safe here: `body` runs synchronously inside `lambda`, and
// JavaScript never interleaves another synchronous call with it, so concurrent
// requests cannot observe each other's depth.
let lambdaDepth = 0;

/**
 * A plain identifier not ending in a digit, so a numeric suffix stays apart:
 * a lambda parameter's nesting depth, a condition placeholder's counter.
 */
export const PARAM_NAME = /^[A-Za-z_]([A-Za-z0-9_]*[A-Za-z_])?$/;

/**
 * A lambda body as {@link lambda} calls it. Its `Expression<never>`
 * parameters fit a callback typed for its own parameter types
 * (`(key: Expression<string>, value: Expression<number>) => …`); a helper
 * whose public signature types the parameters generically
 * ({@link LambdaParams}) takes this type in its implementation signature.
 */
type LambdaBody<U> = (...params: Expression<never>[]) => Expression<U>;

/**
 * `p -> body(p)` for one base, `(a, b) -> body(a, b)` for several; each
 * parameter is named its base plus the nesting depth past zero: `(k, v)` at
 * the top level, `(k1, v1)` one level down.
 */
function lambda<U>(
  bases: readonly string[],
  body: LambdaBody<U>,
): OperationNode {
  const suffix = lambdaDepth === 0 ? "" : `${lambdaDepth}`;
  const params = bases.map((base) => ColumnNode.create(`${base}${suffix}`));
  lambdaDepth++;
  let bodyNode: OperationNode;
  try {
    bodyNode = body(
      ...params.map(
        // Value type `never` fits any callback parameter type
        // (`Expression<string>`, …); table set `never`: no table column.
        (param) =>
          new ExpressionWrapper<ClickHouseDatabase, never, never>(param),
      ),
    ).toOperationNode();
  } finally {
    lambdaDepth--;
  }
  return binaryOperation(
    params.length === 1 ? params[0] : TupleNode.create(params),
    "->",
    bodyNode,
  ).toOperationNode();
}

/**
 * Element types of the one to three arrays a lambda helper walks in step:
 * `[string]` for `arrayFilter(p, [e.tags])`, `[string, number]` for
 * `arrayFilter(p, [e.tags, arrayEnumerateUniq(e.tags)])`. Four arrays are
 * rejected: no caller needs them, and the default names stop at `z`.
 */
type LambdaArrays =
  | [unknown]
  | [unknown, unknown]
  | [unknown, unknown, unknown];

/**
 * `[string, number]` → `[Expression<string>, Expression<number>]`. `NoInfer`:
 * `A` comes from the arrays alone, and a callback with more parameters than
 * arrays, or fewer but at least one, fails to compile.
 */
type LambdaParams<A extends LambdaArrays> = NoInfer<{
  [I in keyof A]: Expression<A[I]>;
}>;

/** `[string, number]` → `[Expression<string[]>, Expression<number[]>]`. */
type LambdaArrayArgs<A extends LambdaArrays> = {
  [I in keyof A]: Expression<A[I][]>;
};

/**
 * The lambda parameter names of {@link arrayFilter}, {@link arrayExists} and
 * {@link arrayMap}, one per array: by default `x`, `y`, `z` (`v` for
 * `arrayMap` over one array), or the names in `params`; inside nested lambdas
 * each gets the depth as suffix (`x1`, `v1`, `skill1`).
 *
 * The helper throws on a name in `params` that ends in a digit (`x1` at the
 * top level would be shadowed by the default `x` one level down) or that
 * appears twice.
 */
type LambdaOptions<A extends LambdaArrays> = {
  params?: NoInfer<{ [I in keyof A]: string }>;
};

/**
 * `fn(params -> body, ...arrays)`, the call every lambda helper emits, with
 * the names {@link LambdaOptions} describes:
 * `lambdaCall("arrayExists", p, [a, b], undefined, "x")` →
 * `arrayExists((x, y) -> p(x, y), a, b)`.
 */
function lambdaCall<T>(
  fn: string,
  body: LambdaBody<unknown>,
  arrays: readonly Expression<unknown[]>[],
  params: readonly string[] | undefined,
  oneArrayName: string,
): ChExpression<T> {
  if (params) {
    assertLambdaParamNames(params);
  }
  const names =
    params ??
    (arrays.length === 1
      ? [oneArrayName]
      : ["x", "y", "z"].slice(0, arrays.length));
  return functionCall(fn, [lambda(names, body), ...arrays]);
}

/**
 * ClickHouse `arrayMap(v -> body, array)` for `arrayMap(b, [a])`, or
 * `arrayMap((x, y) -> body, a, b)` for `arrayMap(b, [a, b])`. `body`
 * receives one lambda parameter per array, named as {@link LambdaOptions}
 * says. The lambda is built as a `->` binary operation; Kysely has no lambda
 * node.
 */
export function arrayMap<A extends LambdaArrays, U>(
  body: (...elements: LambdaParams<A>) => Expression<U>,
  arrays: LambdaArrayArgs<A>,
  options?: LambdaOptions<A>,
): ChExpression<U[]>;

export function arrayMap<U>(
  body: LambdaBody<U>,
  arrays: readonly Expression<unknown[]>[],
  options: { params?: readonly string[] } = {},
): ChExpression<U[]> {
  return lambdaCall("arrayMap", body, arrays, options.params, "v");
}

/**
 * Throws `QueryCompileError` on a caller-chosen lambda parameter name that
 * ends in a digit or repeats; see {@link LambdaOptions}.
 */
function assertLambdaParamNames(params: readonly string[]): void {
  for (const [index, param] of params.entries()) {
    if (!PARAM_NAME.test(param)) {
      throw new QueryCompileError(
        `Lambda parameter "${param}" must be a plain identifier that does not end in a digit.`,
      );
    }
    if (params.indexOf(param) !== index) {
      throw new QueryCompileError(
        `Lambda parameter "${param}" is named twice; give each array its own name.`,
      );
    }
  }
}
