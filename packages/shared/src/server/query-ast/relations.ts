import {
  AliasNode,
  ColumnNode,
  IdentifierNode,
  ReferenceNode,
  TableNode,
  type JoinNode,
  type JoinType,
  type OperationNode,
  type SelectionNode,
  type SelectQueryNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import { FinalTableNode, unwrapFinalTable } from "./nodes";

/**
 * One FROM item or JOIN table of a select, as every pass and the compiler
 * read it:
 *
 *     scores as s final  →  { source: scores, table: scores, alias: "s" }
 *     (select …) as sub  →  { source: (select …), alias: "sub" }
 *
 * FINAL wraps the aliased item, so one FINAL and then one alias are peeled.
 * Any other nesting (an alias around FINAL, FINAL around FINAL) stays in
 * `source`, which is then neither a table nor a subquery, and the tenancy
 * pass rejects it.
 */
export type Relation = {
  /** The item as the select holds it: `scores as s final`. */
  node: OperationNode;
  /** What the item reads: a table, a subquery, raw SQL or a table function. */
  source: OperationNode;
  /** `source` when it is a table reference, schema-qualified or not. */
  table?: TableNode;
  /** The alias, when it is a plain name. */
  alias?: string;
};

/** The FROM items of `node`, then its JOIN tables. */
export function selectRelations(node: SelectQueryNode): Relation[] {
  return [
    ...(node.from?.froms ?? []),
    ...(node.joins ?? []).map((join) => join.table),
  ].map(describeRelation);
}

/** `the select from "s"`, by its first named relation, else `a select`. */
export function selectLabel(node: SelectQueryNode): string {
  const from = selectRelations(node)
    .map(({ alias, table }) => alias ?? table?.table.identifier.name)
    .find(Boolean);
  return from ? `the select from "${from}"` : "a select";
}

/** A select-list item aliased by a plain name: `<expr> as x`. */
export function isPlainAlias(
  selection: OperationNode,
): selection is AliasNode & { alias: IdentifierNode } {
  return AliasNode.is(selection) && IdentifierNode.is(selection.alias);
}

/**
 * Join types whose ON clause drops non-matching rows of their joined item (the
 * right side): an INNER join drops both sides', a LEFT join only the joined
 * item's. Neither null-extends the chain on its left. A project condition
 * there scopes the joined item, and a conjunct narrows its dedup seek.
 */
export const JOINED_ITEM_FILTERING_JOINS: ReadonlySet<JoinType> = new Set([
  "InnerJoin",
  "LeftJoin",
]);

/**
 * Join types whose ON clause drops non-matching rows of the chain on their
 * left (every item before them): an INNER join drops both sides', a RIGHT join
 * only the left side's. Neither null-extends its own joined item.
 */
const LEFT_CHAIN_FILTERING_JOINS: ReadonlySet<JoinType> = new Set([
  "InnerJoin",
  "RightJoin",
]);

/**
 * Whether a join of the select can null-extend one of its items: return a row
 * where the item has no match, its columns filled with defaults (`''` for a
 * String, since `join_use_nulls` is off). In `a join b join c`, which reads
 * `((a join b) join c)`:
 * - a LEFT or FULL join null-extends its own item (`b` for `join b`);
 * - a RIGHT or FULL join null-extends every item before it (`a`, `b` for
 *   `join c`);
 * - any other join type counts as null-extending, so callers fail closed.
 *
 * @param joinsAfter the joins that follow the item in the chain: for `a` in
 *   `a join b join c`, `[join b, join c]`; for `b`, `[join c]`
 * @param join the item's own join; absent for the FROM item
 */
export function canNullExtend(
  joinsAfter: ReadonlyArray<JoinNode>,
  join?: JoinNode,
): boolean {
  const keptByOwnJoin =
    join === undefined || LEFT_CHAIN_FILTERING_JOINS.has(join.joinType);
  const keptByJoinsAfter = joinsAfter.every(({ joinType }) =>
    JOINED_ITEM_FILTERING_JOINS.has(joinType),
  );
  return !(keptByOwnJoin && keptByJoinsAfter);
}

/**
 * The clause where a condition on one item of a select's join chain filters
 * that item, while the rows a join null-extends it in stay. An ON condition
 * filters only the side its join can null-extend, so:
 * - an INNER or LEFT join's item: its own ON;
 * - the FROM item, or a RIGHT join's item, that no join null-extends: WHERE;
 * - the FROM item, or a RIGHT join's item, that a later join null-extends:
 *   the ON of the first later INNER or RIGHT join, which has the item on its
 *   left side. A LEFT join in between keeps the item's rows and is skipped;
 * - none: a FULL join's item, or an item a FULL join null-extends before any
 *   INNER or RIGHT join, since a FULL join's ON filters neither side. Any
 *   other join type has none too, so callers fail closed.
 *
 * In `a right join b left join c right join d`: `a` → the ON of `join b`,
 * `b` → the ON of `join d`, `c` → its own ON, `d` → WHERE.
 *
 * @param joins the select's joins, in order
 * @param item the item's position: 0 for the FROM item, `i` for the table of
 *   `joins[i - 1]`
 */
export function filteringClause(
  joins: ReadonlyArray<JoinNode>,
  item: number,
): FilteringClause {
  const own = item === 0 ? undefined : joins[item - 1];
  if (own !== undefined && JOINED_ITEM_FILTERING_JOINS.has(own.joinType)) {
    return { clause: "on", join: item - 1 };
  }
  if (own !== undefined && own.joinType !== "RightJoin") {
    return { clause: "none" };
  }
  const joinsAfter = joins.slice(item);
  if (!canNullExtend(joinsAfter, own)) return { clause: "where" };
  // A later join is neither INNER nor LEFT, so `first` is at least 0.
  const first = joinsAfter.findIndex(({ joinType }) => joinType !== "LeftJoin");
  return LEFT_CHAIN_FILTERING_JOINS.has(joinsAfter[first].joinType)
    ? { clause: "on", join: item + first }
    : { clause: "none" };
}

/**
 * The clause {@link filteringClause} picks for an item:
 * - `where`: the select's WHERE, since no join null-extends the item;
 * - `on`: the ON of `joins[join]`, which drops only the item's non-matching
 *   rows and keeps every row a join null-extends it in;
 * - `none`: no clause filters the item alone (a FULL join's item, or an
 *   unknown join type); callers reject the item.
 */
export type FilteringClause =
  | { clause: "where" }
  | { clause: "on"; join: number }
  | { clause: "none" };

/**
 * Output name of a select-list item: `expr as name` → `name`, an unaliased
 * `e.col` → `col`. Undefined for anything else (`*`, an unaliased function
 * call, raw SQL).
 */
function selectionOutputName({ selection }: SelectionNode): string | undefined {
  if (isPlainAlias(selection)) return selection.alias.name;
  if (ReferenceNode.is(selection) && ColumnNode.is(selection.column)) {
    return selection.column.column.name;
  }
  return undefined;
}

/**
 * Output names of a select list, in select order. Throws `QueryCompileError`
 * when a select has no output name or two selects share one; `describe`
 * names the select list in the message.
 */
export function selectOutputNames(
  selections: readonly SelectionNode[],
  describe: string,
): string[] {
  const names = selections.map((selection, index) =>
    selectionNameOrThrow(selection, index, describe),
  );
  assertDistinctNames(names, describe);
  return names;
}

function selectionNameOrThrow(
  selection: SelectionNode,
  index: number,
  describe: string,
): string {
  const name = selectionOutputName(selection);
  if (name !== undefined) return name;
  throw new QueryCompileError(
    `${describe}: select ${index + 1} has no output name. Alias it, or select a column.`,
  );
}

function assertDistinctNames(names: readonly string[], describe: string): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      throw new QueryCompileError(
        `${describe}: two selects share the output name "${name}".`,
      );
    }
    seen.add(name);
  }
}

export function describeRelation(node: OperationNode): Relation {
  const withoutFinal = FinalTableNode.is(node) ? unwrapFinalTable(node) : node;
  const aliased = AliasNode.is(withoutFinal) ? withoutFinal : undefined;
  const source = aliased ? aliased.node : withoutFinal;
  return {
    node,
    source,
    table: TableNode.is(source) ? source : undefined,
    alias:
      aliased && IdentifierNode.is(aliased.alias)
        ? aliased.alias.name
        : undefined,
  };
}
