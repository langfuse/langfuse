/**
 * GROUP BY modifiers (`GROUPING SETS`, `ROLLUP`, `CUBE`) and `grouping()`.
 */
import { ExpressionWrapper, type Expression } from "kysely";
import { GroupingSetsNode, asOperationNode } from "../nodes";
import { QueryCompileError } from "../errors";
import { type ChExpression, functionCall } from "./builders";

/**
 * ClickHouse `GROUPING SETS ((a, b), (a))`, the one item of a GROUP BY:
 * `.groupBy((eb) => [groupingSets([[eb.ref("t.a"), eb.ref("t.b")], [eb.ref("t.a")]])])`.
 * Each set groups the rows on its own; the result holds the rows of every
 * set; an empty set `[]` is the grand total. Anywhere else, or beside another
 * GROUP BY key, the compile throws.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function groupingSets(
  sets: ReadonlyArray<ReadonlyArray<Expression<unknown>>>,
): ChExpression<unknown> {
  if (sets.length === 0) {
    throw new QueryCompileError(
      "groupingSets needs at least one set; write [[]] for the grand total only.",
    );
  }
  return new ExpressionWrapper(
    asOperationNode(
      GroupingSetsNode.create(
        "sets",
        sets.map((set) => set.map((key) => key.toOperationNode())),
      ),
    ),
  );
}

/**
 * ClickHouse `ROLLUP(a, b)`, the one item of a GROUP BY: the sets `(a, b)`,
 * `(a)` and `()`, each key list prefix down to the grand total, without
 * spelling them out in {@link groupingSets}. With no matching row it returns
 * no rows, while `groupingSets` with `[]` still returns the grand total.
 * Anywhere else, or beside another GROUP BY key, the compile throws.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function rollup(
  keys: ReadonlyArray<Expression<unknown>>,
): ChExpression<unknown> {
  return groupingKeyList("rollup", keys);
}

/**
 * ClickHouse `CUBE(a, b)`, the one item of a GROUP BY: one set per subset of
 * the keys, `(a, b)`, `(a)`, `(b)` and `()`. With no matching row it returns
 * no rows, while `groupingSets` with `[]` still returns the grand total.
 * Anywhere else, or beside another GROUP BY key, the compile throws.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function cube(
  keys: ReadonlyArray<Expression<unknown>>,
): ChExpression<unknown> {
  return groupingKeyList("cube", keys);
}

/** The {@link GroupingSetsNode} of {@link rollup} or {@link cube}; its `create` throws on no key, which ClickHouse rejects as a syntax error. */
function groupingKeyList(
  form: "rollup" | "cube",
  keys: ReadonlyArray<Expression<unknown>>,
): ChExpression<unknown> {
  return new ExpressionWrapper(
    asOperationNode(
      GroupingSetsNode.create(form, [keys.map((key) => key.toOperationNode())]),
    ),
  );
}

/**
 * ClickHouse `grouping(a, b)` under {@link groupingSets}, {@link rollup} or
 * {@link cube}: a bit per argument, the first argument the highest, set when
 * the row's set does not group by that key (`grouping(b)` is 1 on the rows of
 * set `(a)`). A rolled-up key reads its type's default there, `''` for a
 * String, so `grouping` tells those rows apart from a real `''`. ClickHouse
 * rejects an argument that is not a GROUP BY key.
 *
 * @example
 * // groupingSets([[a, b], [a], []]) or rollup([a, b]) → grouping(a, b)
 * // (a, b) rows: 0 · (a) rows: 1 · () grand total: 3
 * // cube([a, b]) also has (b) rows: 2
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function grouping(
  ...columns: Expression<unknown>[]
): ChExpression<number> {
  return functionCall("grouping", columns);
}
