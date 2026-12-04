import {
  AliasNode,
  BinaryOperationNode,
  ColumnNode,
  IdentifierNode,
  OperatorNode,
  ReferenceNode,
  SelectQueryNode,
  TupleNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { cteName } from "./ctes";
import { UnscopedRelationError } from "./errors";
import {
  ArrayJoinNode,
  FinalTableNode,
  PLAIN_IDENTIFIER,
  isRawReference,
  unwrapFinalTable,
  walkNodes,
} from "./nodes";
import { relationName, selectRelations } from "./relations";
import { REGISTRY_COLUMN_NAMES } from "./schema";

/**
 * Rejects every name that ClickHouse could resolve before a relation name,
 * so `t.project_id`, the predicate the tenancy pass injects, always reads the
 * column of relation `t`. ClickHouse looks a qualifier up as an expression
 * alias first, and as a column of the relation itself before the relation:
 *
 *     select cast(tuple('p'), 'Tuple(project_id String)') as t
 *     from traces as t where t.project_id = 'p'   -- reads the tuple, not t
 *
 * Rejected, over the whole query (subqueries, CTE bodies and UNION branches
 * included, so no scope rule decides the outcome):
 * - an expression alias (`… as t` anywhere outside FROM/JOIN), an ARRAY JOIN
 *   alias, or a lambda parameter named like a FROM/JOIN relation (its alias,
 *   else its table name) or a CTE;
 * - a FROM/JOIN alias named like a registry column.
 *
 * In `compilerPasses` the rename pass before this one (`relationRename.ts`)
 * gives a relation a fresh name when only select-list aliases collide with
 * it, so a select-list alias reaches this check named like a relation only
 * where that pass leaves the name alone.
 */
export class NameShadowingPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    assertNoShadowing(args.node);
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/**
 * The relation names of a whole query, subqueries, CTE bodies and UNION
 * branches included: `with x as (…) select … from traces as t join scores`
 * → names `x`, `t`, `scores`; CTEs `x`; aliases `t`.
 */
export type QueryRelationNames = {
  /** Every CTE name and FROM/JOIN name (its alias, else its table name). */
  names: Set<string>;
  /** Every CTE name. */
  ctes: Set<string>;
  /** The FROM/JOIN aliases that are plain names. */
  aliases: Set<string>;
  /** FROM/JOIN alias nodes, by identity: every other alias names an expression. */
  aliasNodes: Set<OperationNode>;
};

/**
 * {@link QueryRelationNames} of `root`, read from every select of the tree.
 * Shared by this check and the rename pass, so both see the same names.
 */
export function collectRelationNames(root: OperationNode): QueryRelationNames {
  const collected: QueryRelationNames = {
    names: new Set(),
    ctes: new Set(),
    aliases: new Set(),
    aliasNodes: new Set(),
  };
  walkNodes(root, (node) => {
    if (!SelectQueryNode.is(node)) return;
    for (const cte of node.with?.expressions ?? []) {
      const name = cteName(cte);
      collected.names.add(name);
      collected.ctes.add(name);
    }
    for (const relation of selectRelations(node)) {
      const aliasNode = relationAlias(relation.node);
      if (aliasNode) collected.aliasNodes.add(aliasNode);
      if (relation.alias) collected.aliases.add(relation.alias);
      const name = relationName(relation);
      if (name !== undefined) collected.names.add(name);
    }
  });
  return collected;
}

/**
 * Throws `UnscopedRelationError` for a FROM/JOIN alias named like a registry
 * column, then for an expression name (see {@link expressionNames}) named
 * like a relation.
 */
function assertNoShadowing(root: OperationNode): void {
  const {
    names: relationNames,
    aliases,
    aliasNodes: relationAliases,
  } = collectRelationNames(root);
  for (const alias of aliases) {
    if (REGISTRY_COLUMN_NAMES.has(alias)) {
      throw new UnscopedRelationError(
        `FROM/JOIN alias "${alias}" is also a column name: ClickHouse reads "${alias}.<field>" as a subcolumn of that column. Choose another alias.`,
      );
    }
  }

  walkNodes(root, (node) => {
    for (const name of expressionNames(node, relationAliases)) {
      if (relationNames.has(name)) {
        throw new UnscopedRelationError(
          `"${name}" names both a relation and an expression (a select or ARRAY JOIN alias, or a lambda parameter): ClickHouse reads "${name}.<column>" from the expression, so a qualified column of the relation would read it instead. Rename one of them.`,
        );
      }
    }
  });
}

/** The alias node of a FROM/JOIN item: `as t` in `traces as t [final]`. */
function relationAlias(node: OperationNode): OperationNode | undefined {
  const withoutFinal = FinalTableNode.is(node) ? unwrapFinalTable(node) : node;
  return AliasNode.is(withoutFinal) ? withoutFinal : undefined;
}

/**
 * The names `node` binds as an expression, if any: `t` for `… as t` (unless
 * `as t` is in `relationAliases`), each ARRAY JOIN alias, each lambda
 * parameter. Throws `UnscopedRelationError` for a name that is not plain.
 */
export function expressionNames(
  node: OperationNode,
  relationAliases: ReadonlySet<OperationNode>,
): string[] {
  if (AliasNode.is(node)) {
    return relationAliases.has(node) ? [] : [boundName(node.alias)];
  }
  // ARRAY JOIN is an extra select field, outside Kysely's node kinds.
  const clause: { kind: string } = node;
  if (ArrayJoinNode.is(clause)) {
    return clause.items.map((item) => item.alias.name);
  }
  if (
    BinaryOperationNode.is(node) &&
    OperatorNode.is(node.operator) &&
    node.operator.operator === "->"
  ) {
    const params = TupleNode.is(node.leftOperand)
      ? node.leftOperand.values
      : [node.leftOperand];
    return params.map(boundName);
  }
  return [];
}

/**
 * The name an alias or lambda parameter binds: `t` for `as t` and the
 * lambda parameter `sql.ref("t")`. Throws for any other shape, whose name the
 * pass cannot check.
 */
function boundName(node: OperationNode): string {
  // The compiler rejects an identifier that is not a plain name.
  if (IdentifierNode.is(node)) return node.name;
  const name = nameText(node);
  if (name === undefined || !PLAIN_IDENTIFIER.test(name)) {
    throw new UnscopedRelationError(
      "An alias or lambda parameter must be a plain name: the shadowing check cannot tell which relation another shape would shadow.",
    );
  }
  return name;
}

/** The name a name node writes; `sql.ref("t")` writes `t`. */
function nameText(node: OperationNode): string | undefined {
  if (IdentifierNode.is(node)) return node.name;
  if (ColumnNode.is(node)) return node.column.name;
  if (ReferenceNode.is(node) && ColumnNode.is(node.column) && !node.table) {
    return node.column.column.name;
  }
  if (isRawReference(node)) return nameText(node.parameters[0]);
  return undefined;
}
