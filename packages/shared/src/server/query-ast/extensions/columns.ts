/**
 * Every column of a relation as an explicit select list, the replacement for
 * `*`, which the compiler rejects (`stars.ts`).
 */
import { type SelectQueryBuilder } from "kysely";

import { QueryCompileError } from "../errors";
import { selectOutputNames } from "../relations";

/**
 * One `<alias>.<column> as <column>` select per column of the row `O`, each
 * column paired with its own name. `ColumnsOf<"t", { id: string; n: number }>`
 * is `"t.id as id" | "t.n as n"`, never `"t.id as n"`.
 */
type ColumnsOf<A extends string, O> = {
  [C in keyof O & string]: `${A}.${C} as ${C}`;
}[keyof O & string];

/**
 * Every output column of `source`, the subquery or CTE body builder that
 * `alias` names in the FROM/JOIN, as `alias.col as col` selects in the
 * source's select order (as ClickHouse expands `alias.*`), for `.select(...)`
 * in place of `.selectAll(alias)`:
 *
 *     .selectFrom(sub.as("s")).select(columnsOf("s", sub))
 *       → select s.id as id, s.name as name from (<sub>) as s
 *
 * Kysely checks each select against the query, so a wrong `alias` is a type
 * error, and the output row is the source's. Each select is aliased, so a
 * sibling select under one of the names fails the compile
 * (`DuplicateOutputNamePlugin`) instead of ClickHouse renaming one of them.
 *
 * Throws `QueryCompileError` when a source select has no output name (`*`,
 * an unaliased function call, raw SQL), when two source selects share one
 * (ClickHouse would expand `alias.*` to both, one as `s.id`), or when the
 * source has no select at all.
 */
export function columnsOf<A extends string, O>(
  alias: A,
  source: SelectQueryBuilder<any, any, O>,
): ReadonlyArray<ColumnsOf<A, O>>;
export function columnsOf(
  alias: string,
  source: SelectQueryBuilder<any, any, unknown>,
): readonly string[] {
  const selections = source.toOperationNode().selections ?? [];
  if (selections.length === 0) {
    throw new QueryCompileError(
      `columnsOf("${alias}", …) got a source without selects, so it has no columns to list.`,
    );
  }
  const names = selectOutputNames(
    selections,
    `The source of columnsOf("${alias}", …)`,
  );
  return names.map((name) => `${alias}.${name} as ${name}`);
}
