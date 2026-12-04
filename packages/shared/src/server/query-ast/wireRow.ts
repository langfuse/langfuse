import {
  type Compilable,
  type InferResult,
  type SelectQueryBuilder,
} from "kysely";

/**
 * Result-row types of AST queries as they arrive from ClickHouse, derived
 * from the builder, so a row type can't drift from its select list.
 *
 * A builder's `InferResult` holds the registry's logical types
 * (`ClickHouseDatabase`), what a caller binds. The JSON a read returns:
 * - `DateTime` / `DateTime64` arrive as `YYYY-MM-DD hh:mm:ss[.ffffff]`
 *   strings, also inside arrays, maps, tuples and `Nullable`;
 * - integers, `UInt64` and `count()` included, arrive as numbers, as the
 *   inferred row types them. This relies on the ClickHouse version `main`
 *   requires (25.12, Langfuse Cloud included), whose JSON output leaves
 *   64-bit integers unquoted by default; they arrive quoted only if an
 *   operator sets `output_format_json_quote_64bit_integers = 1` or pins
 *   `compatibility` below 25.8.
 *
 * So a wire row is the inferred row with each `Date` replaced by `string`:
 *
 *   select e.span_id as id, e.completion_start_time, e.usage_details
 *   → { id: string; completion_start_time: string | null;
 *       usage_details: Record<string, number> }
 *
 * Correct only if (a wrong premise gives a wrong type, no error):
 * - each `eb.fn<T>` / `sql<T>` declares the right `T`;
 * - the registry matches the DDL, which CI checks
 *   (`query-ast-registry-ddl.servertest.ts`).
 *
 * Wire values the type does not model (it says something else):
 * - a `Float64` NaN or infinity arrives as `null`, typed `| null` only
 *   where a helper declares it (`avgIf`, `medianExact`, `quantile`);
 * - an integer above 2^53 arrives rounded;
 * - a left-joined column is typed `| null`, but under the default
 *   `join_use_nulls = 0` an unmatched row sends the column's default (`""`,
 *   epoch, `[]`), never `null`.
 *
 * Type only: nothing checks rows at runtime, `queryClickhouseAst` casts the
 * JSON.
 */

/**
 * A logical value as JSON sends it: `Date` → `string`, at any depth. The
 * mapped branch covers arrays too: a mapped type over an array type maps its
 * elements and stays an array.
 */
type WireValue<T> = T extends Date
  ? string
  : T extends object
    ? { [K in keyof T]: WireValue<T[K]> }
    : T;

/**
 * Stands in for a row Kysely could not infer. Reading a column fails `tsc`
 * with "does not exist on type <this name>", so the name carries the fix.
 * Compile time only: the query and its rows at runtime are unchanged, and
 * code that reads no column (`rows.length`) still compiles.
 *
 * Cause, either of:
 * - a `scopedToEvents` helper passed directly, `.select(helper)`. Its
 *   `ReadsEvents` parameter defeats inference, and the row comes out as
 *   `never` for a plain select, an index signature under `$if`;
 * - an alias that is a `string`, not a literal,
 *   `.select((eb) => eb.ref("e.span_id").as(alias))`: the row has no static
 *   keys.
 *
 * Fix: `.select((eb) => helper(eb))` types the row; alias with string
 * literals. The callback is the rule; `WireRow` only names it where it can.
 *
 * One level down, a best-effort net: a helper passed directly in a CTE,
 * FROM or join subquery body of the outer query types that relation
 * `never`, and `WireRow` gives this row whatever the outer query selects (a
 * `tsc` error on an outer clause shows `{ t: never }`). Not caught, the row
 * stays typed with no error:
 * - deeper nesting: a CTE inside a subquery, a `with` inside a CTE body, a
 *   subquery inside a subquery;
 * - a join added under `$if`;
 * - a scalar subquery in a select list (its column types `null`).
 * A join `ON` over the `never` relation raises no error; later clauses and
 * row reads do. False positive: a CTE named like a registry table whose
 * column is a literal of another type (`with("scores", …literal("").as("value"))`)
 * makes the relation `never` and gets this row, with no helper involved; a
 * non-literal mismatch (`countAll<number>().as("id")`) stays typed.
 */
type SelectHelperNeedsCallback_UseSelectEbToHelperEb = {
  wireRowError: "row type not inferred: call select helpers as .select((eb) => helper(eb)), alias with string literals";
};

/** The relations a select `Q` can read: tables, views, CTEs, subqueries. */
type QueryDb<Q> = Q extends SelectQueryBuilder<infer DB, any, any> ? DB : {};

/** Names of relations in `DB` typed `never`. */
type NeverRelations<DB> = {
  [K in keyof DB]-?: [DB[K]] extends [never] ? K : never;
}[keyof DB];

/**
 * One result row of the AST select `Q` on the wire; `queryClickhouseAst`
 * types its rows with it. A select added under `$if` is an optional key.
 * A `never` row has every key (`keyof never` is `string | number | symbol`),
 * so the `string` check catches it too. That check reads the row, so it
 * stays outermost: for a row generic in a caller's type parameter it keeps
 * `WireRow` deferred, and declaration emit names it instead of inlining an
 * arm that `web` then fails to evaluate (TS2589).
 */
export type WireRow<Q extends Compilable<unknown>> =
  string extends keyof InferResult<Q>[number]
    ? SelectHelperNeedsCallback_UseSelectEbToHelperEb
    : [NeverRelations<QueryDb<Q>>] extends [never]
      ? WireValue<InferResult<Q>[number]>
      : SelectHelperNeedsCallback_UseSelectEbToHelperEb;
