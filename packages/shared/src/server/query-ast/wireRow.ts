import { type Compilable, type InferResult } from "kysely";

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
 *   `never` for a plain select, an index signature under `$if`; in a CTE
 *   or subquery body, the outer row's columns come out `never`;
 * - an alias that is a `string`, not a literal,
 *   `.select((eb) => eb.ref("e.span_id").as(alias))`: the row has no static
 *   keys.
 *
 * Fix: `.select((eb) => helper(eb))` types the row; alias with string
 * literals.
 */
type SelectHelperNeedsCallback_UseSelectEbToHelperEb = {
  wireRowError: "row type not inferred: call select helpers as .select((eb) => helper(eb)), alias with string literals";
};

/** Keys of `R` whose column is typed `never`. */
type NeverKeys<R> = {
  [K in keyof R]-?: [R[K]] extends [never] ? K : never;
}[keyof R];

/**
 * One result row of the AST select `Q` on the wire; `queryClickhouseAst`
 * types its rows with it. A select added under `$if` is an optional key.
 */
export type WireRow<Q extends Compilable<unknown>> = [
  InferResult<Q>[number],
] extends [never]
  ? SelectHelperNeedsCallback_UseSelectEbToHelperEb
  : string extends keyof InferResult<Q>[number]
    ? SelectHelperNeedsCallback_UseSelectEbToHelperEb
    : [NeverKeys<InferResult<Q>[number]>] extends [never]
      ? WireValue<InferResult<Q>[number]>
      : SelectHelperNeedsCallback_UseSelectEbToHelperEb;
