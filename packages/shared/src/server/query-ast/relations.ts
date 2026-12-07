import {
  AliasNode,
  IdentifierNode,
  TableNode,
  type OperationNode,
  type SelectQueryNode,
} from "kysely";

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

/**
 * The name a qualified column reads `relation` by: its alias, else its table
 * name (`scores as s` → `s`, `traces` → `traces`); none for an unaliased
 * subquery.
 */
export function relationName({ alias, table }: Relation): string | undefined {
  return alias ?? table?.table.identifier.name;
}

/** `the select from "s"`, by its first named relation, else `a select`. */
export function selectLabel(node: SelectQueryNode): string {
  const from = selectRelations(node).map(relationName).find(Boolean);
  return from ? `the select from "${from}"` : "a select";
}

/** A select-list item aliased by a plain name: `<expr> as x`. */
export function isPlainAlias(
  selection: OperationNode,
): selection is AliasNode & { alias: IdentifierNode } {
  return AliasNode.is(selection) && IdentifierNode.is(selection.alias);
}

/**
 * The leading name of a reference's table part: `t` for `t.col`, and `e` for
 * `e.skills_available.skillName`, whose table part is `e.skills_available`.
 */
export function qualifierOf(table: TableNode): string {
  return table.table.schema?.name ?? table.table.identifier.name;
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
