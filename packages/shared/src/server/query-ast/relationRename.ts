import {
  AliasNode,
  BinaryOperationNode,
  ColumnNode,
  CommonTableExpressionNameNode,
  CommonTableExpressionNode,
  FromNode,
  IdentifierNode,
  JoinNode,
  OperatorNode,
  ReferenceNode,
  SelectAllNode,
  SelectQueryNode,
  TableNode,
  UnaryOperationNode,
  type SelectionNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryId,
  type RootOperationNode,
} from "kysely";

import { UnscopedRelationError } from "./errors";
import { IN_OPERATOR } from "./functionGuard";
import {
  FinalTableNode,
  finalTable,
  unwrapFinalTable,
  walkNodes,
} from "./nodes";
import {
  isPlainAlias,
  qualifierOf,
  relationName,
  selectLabel,
  selectRelations,
} from "./relations";
import { REGISTRY_COLUMN_NAMES, REGISTRY_TABLES } from "./schema";
import {
  collectRelationNames,
  expressionNames,
  type QueryRelationNames,
} from "./shadowing";
import { ClickHouseOperationNodeTransformer } from "./transformer";

/**
 * Lets a select-list alias take the name of a relation of the same query,
 * so a caller can name an output column after user data (a score name):
 *
 *     select r.name as r from (select … from events as e) as r
 *     → select __lf_r.name as r from (select … from events as e) as __lf_r
 *
 * A relation name (FROM/JOIN alias, unaliased table, CTE) that a select-list
 * alias of any select also names gets one fresh name across the whole
 * query. Every relation use of the name changes with it:
 * - column qualifiers: `r.col`, `sql.ref("r.col")`;
 * - FROM/JOIN aliases;
 * - CTE declarations and CTE reads;
 * - an unaliased registry table gets the fresh name as its alias
 *   (`traces as __lf_traces`).
 *
 * Output aliases never change: they are the caller's column names.
 *
 * In a query with a rename, every result key is an explicit alias, so none
 * can carry a generated name. The pass aliases each bare column by its own
 * name (`s.id` → `__lf_s.id as id`, `trace_id` → `trace_id as trace_id`) in
 * every select except IN/EXISTS subqueries and what lies below them. Scalar
 * subqueries are included wherever they sit: ClickHouse keys a multi-column
 * one's tuple by its items, and a column read carries those keys onward.
 *
 * Because the fresh name is used nowhere else in the query, renaming every
 * relation use of a name keeps each reference on the relation it read, with
 * no scope resolution. A qualifier is read as a relation qualifier, as
 * tenancy and routing read it.
 *
 * Not modeled: a qualifier that reads a column, not a relation. An output
 * alias read as one (`sql.ref("t.1")`, `aliasRef("e.keys")`, `tupleElement`
 * on the alias), or a subquery or CTE output column read as `col.sub`, moves
 * onto the renamed relation with it. ClickHouse then rejects the query, or
 * reads the relation's column of that name if it has one.
 *
 * Left alone, for `NameShadowingPlugin` to reject:
 * - a name an ARRAY JOIN alias, a lambda parameter or an alias outside a
 *   select list also binds: code chose it, and renaming would move the
 *   qualifiers that read the lambda parameter or ARRAY JOIN element;
 * - a registry column name: `metadata.keys` may read a subcolumn of column
 *   `metadata`, not relation `metadata`.
 *
 * Rejected with `UnscopedRelationError`:
 * - a renamed relation read as a bare name in an expression
 *   (`toJSONString(t)`), which would read the output alias;
 * - in each of those selects, an item that is neither
 *   a bare column nor aliased by a plain name (`*`, `s.*`, `lower(s.name)`,
 *   `sql.ref("s.id")`): it has no name to alias it by. Alias the item
 *   (`lower(s.name) as name`);
 * - in those selects, a qualified bare column whose name its select also
 *   reads unqualified outside the item, at any relation count: a column read
 *   (`t.id` with `where id = …`, a lambda parameter `id` too) or a qualifier
 *   that names no relation of that select (`t.metadata` with
 *   `metadata.keys`). The added alias would turn the read into an alias
 *   read. Reads in every select below it count too (a correlated EXISTS
 *   reading `id` binds the alias as well), even one that resolves in its
 *   own scope, and so do reads in every CTE body of the query, wherever
 *   declared; CTE names and column lists do not. Qualify the read or alias
 *   the item;
 * - in those selects, a bare column named like an explicit alias of its
 *   select (`s.id, s.trace_id as id`): its added alias would be a second
 *   `id`. Alias the bare column.
 *
 * A query with no collision comes back as the same node.
 */
export class RelationRenamePlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    const relations = collectRelationNames(args.node);
    const results = resultSelects(args.node);
    const renames = relationRenames(args.node, relations, results);
    if (renames.size === 0) return args.node;
    assertEveryItemNamed(args.node, results, renames);
    return new RelationRenameTransformer(
      renames,
      relations.ctes,
      results,
    ).transformNode(args.node);
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/**
 * Each relation name to rename, with its fresh name: `r` → `__lf_r`. Once
 * any is renamed, every bare column becomes an output alias too, so a
 * relation it names is renamed as well; that adds no bare column, so one
 * more round settles it.
 */
function relationRenames(
  root: OperationNode,
  relations: QueryRelationNames,
  results: ReadonlySet<SelectQueryNode>,
): ReadonlyMap<string, string> {
  const { outputs, others } = boundNames(root, relations.aliasNodes);
  const renames = renamesFor(root, relations, outputs, others);
  if (renames.size === 0) return renames;
  const aliased = new Set([...outputs, ...bareColumnNames(results)]);
  return renamesFor(root, relations, aliased, others);
}

/**
 * The selects the rename checks and aliases: every select of the query
 * except the subquery of an IN or EXISTS and everything below it. Those
 * yield only `0`/`1`, so none of their keys reaches the result.
 * - included: the root, UNION branches, FROM/JOIN subqueries, CTE bodies,
 *   scalar subqueries anywhere (select list, WHERE, ON, function arguments);
 * - skipped: the right operand of `in`, `not in`, `global in`, `global not
 *   in`, and the operand of `exists`, `not exists`.
 */
function resultSelects(root: OperationNode): Set<SelectQueryNode> {
  const selects = new Set<SelectQueryNode>();
  const visit = (node: OperationNode): boolean | void => {
    if (SelectQueryNode.is(node)) selects.add(node);
    if (UnaryOperationNode.is(node) && OperatorNode.is(node.operator)) {
      if (/exists$/i.test(node.operator.operator)) return false;
    }
    if (BinaryOperationNode.is(node) && OperatorNode.is(node.operator)) {
      if (IN_OPERATOR.test(node.operator.operator)) {
        walkNodes(node.leftOperand, visit);
        return false;
      }
    }
  };
  walkNodes(root, visit);
  return selects;
}

/** The renames for the output aliases `outputs`; see {@link relationRenames}. */
function renamesFor(
  root: OperationNode,
  relations: QueryRelationNames,
  outputs: ReadonlySet<string>,
  others: ReadonlySet<string>,
): Map<string, string> {
  const taken = namesInUse(root);
  const renames = new Map<string, string>();
  for (const name of outputs) {
    if (!relations.names.has(name)) continue;
    if (others.has(name) || REGISTRY_COLUMN_NAMES.has(name)) continue;
    const fresh = freshName(name, taken);
    taken.add(fresh);
    renames.set(name, fresh);
  }
  return renames;
}

/**
 * The expression names of the query, by where they bind: `outputs` are the
 * plain select-list aliases of every select, `others` every other expression
 * name (an alias elsewhere, an ARRAY JOIN alias, a lambda parameter).
 */
function boundNames(
  root: OperationNode,
  relationAliases: ReadonlySet<OperationNode>,
): { outputs: Set<string>; others: Set<string> } {
  const outputs = new Set<string>();
  const outputAliases = new Set<OperationNode>(relationAliases);
  walkNodes(root, (node) => {
    if (!SelectQueryNode.is(node)) return;
    for (const { selection } of node.selections ?? []) {
      if (!isPlainAlias(selection)) continue;
      outputs.add(selection.alias.name);
      outputAliases.add(selection);
    }
  });
  const others = new Set<string>();
  walkNodes(root, (node) => {
    for (const name of expressionNames(node, outputAliases)) others.add(name);
  });
  return { outputs, others };
}

/**
 * Throws `UnscopedRelationError` for a select-list item that the rename
 * cannot key by a plain alias: neither aliased by a plain name nor a bare
 * column. Checks the selects the rename aliases, `results`.
 */
function assertEveryItemNamed(
  root: OperationNode,
  results: ReadonlySet<SelectQueryNode>,
  renames: ReadonlyMap<string, string>,
): void {
  const renamed = [...renames.keys()].map((name) => `"${name}"`).join(", ");
  const cteReads = cteBodyReads(root);
  for (const node of results) {
    const selections = node.selections ?? [];
    const select = selectLabel(node);
    const reads = new Set([...unqualifiedReads(node), ...cteReads]);
    const aliases = new Set(
      selections.flatMap(({ selection }) =>
        isPlainAlias(selection) ? [selection.alias.name] : [],
      ),
    );
    for (const [index, { selection }] of selections.entries()) {
      if (isPlainAlias(selection)) continue;
      const column = bareColumnName(selection);
      if (column !== undefined && aliases.has(column)) {
        throw new UnscopedRelationError(
          `Select-list item ${index + 1} (of ${selections.length}) in ${select} is a bare column the compiler aliases as "${column}" in a query that renames a relation (${renamed}), and another item of that select is aliased "${column}". Alias the bare column (\`<expr> as <name>\`).`,
        );
      }
      if (column !== undefined) {
        // An unqualified item's alias names what a read of it binds to anyway.
        const qualified = ReferenceNode.is(selection) && selection.table;
        if (!qualified || !reads.has(column)) continue;
        throw new UnscopedRelationError(
          `Column "${column}" is read unqualified in ${select}, and the compiler aliases select-list item ${index + 1} (of ${selections.length}) as "${column}" in a query that renames a relation (${renamed}): the read would bind to that alias. Qualify the read with its relation's alias ("<alias>.${column}"), or alias the item (\`<expr> as <name>\`).`,
        );
      }
      const item = itemLabel(selection, index, selections.length);
      throw new UnscopedRelationError(
        `Select-list item ${item} in ${select} has no plain alias, in a query that renames a relation (${renamed}, named like a select-list alias). In such a query every result key must be an alias, so that none carries the relation's generated name: the compiler aliases a bare column by its name, any other item needs its own alias (\`<expr> as <name>\`).`,
      );
    }
  }
}

/**
 * The names `select` and every select below it read unqualified:
 * - a column (`id`, a lambda parameter too);
 * - a qualifier naming no relation of that select or one around it
 *   (`metadata` of `metadata.keys`); `outer` holds the latter.
 *
 * A nested read counts even when it resolves in its own select: telling it
 * from a correlated one takes scope resolution. CTE names and column lists
 * are not reads. Each recursion goes one select down the finite tree.
 */
function unqualifiedReads(
  select: SelectQueryNode,
  outer: ReadonlySet<string | undefined> = new Set(),
): Set<string> {
  const relations = new Set([
    ...outer,
    ...selectRelations(select).map(relationName),
  ]);
  const names = new Set<string>();
  walkNodes(Object.values(select), (node) => {
    if (CommonTableExpressionNameNode.is(node)) return false;
    if (SelectQueryNode.is(node)) {
      for (const name of unqualifiedReads(node, relations)) names.add(name);
      return false;
    }
    if (ReferenceNode.is(node) && node.table) {
      const qualifier = qualifierOf(node.table);
      if (!relations.has(qualifier)) names.add(qualifier);
      return false;
    }
    if (ColumnNode.is(node)) names.add(node.column.name);
  });
  return names;
}

/**
 * The {@link unqualifiedReads} of every CTE body in the query. Any select may
 * read a CTE declared anywhere, so each counts them all.
 */
function cteBodyReads(root: OperationNode): Set<string> {
  const names = new Set<string>();
  walkNodes(root, (node) => {
    if (!CommonTableExpressionNode.is(node)) return;
    if (!SelectQueryNode.is(node.expression)) return;
    for (const name of unqualifiedReads(node.expression)) names.add(name);
  });
  return names;
}

/**
 * A rejected select-list item as written, `"*"` or `"s.*"`, else by its
 * 1-based position: `2 (of 3)`.
 */
function itemLabel(
  selection: OperationNode,
  index: number,
  count: number,
): string {
  if (SelectAllNode.is(selection)) return `"*"`;
  if (ReferenceNode.is(selection) && selection.table) {
    return `"${selection.table.table.identifier.name}.*"`;
  }
  return `${index + 1} (of ${count})`;
}

/** The name of every bare column of the selects `results`. */
function bareColumnNames(results: ReadonlySet<SelectQueryNode>): Set<string> {
  const names = new Set<string>();
  for (const node of results) {
    for (const { selection } of node.selections ?? []) {
      const column = bareColumnName(selection);
      if (column !== undefined) names.add(column);
    }
  }
  return names;
}

/** `id` for a bare column `s.id` or `id`; none for any other item. */
function bareColumnName(selection: OperationNode): string | undefined {
  if (!ReferenceNode.is(selection) || SelectAllNode.is(selection.column)) {
    return undefined;
  }
  return selection.column.column.name;
}

/**
 * Every name a fresh name must avoid: each identifier in the query (columns,
 * aliases, tables, CTEs, lambda parameters), every registry table and every
 * registry column.
 */
function namesInUse(root: OperationNode): Set<string> {
  const names = new Set<string>([...REGISTRY_TABLES, ...REGISTRY_COLUMN_NAMES]);
  walkNodes(root, (node) => {
    if (IdentifierNode.is(node)) names.add(node.name);
  });
  return names;
}

/**
 * `__lf_<name>`, else `__lf_<name>_2`, `_3`, …: the first not in `taken`.
 * Terminates because `taken` is finite.
 */
function freshName(name: string, taken: ReadonlySet<string>): string {
  let candidate = `__lf_${name}`;
  for (let n = 2; taken.has(candidate); n++) candidate = `__lf_${name}_${n}`;
  return candidate;
}

/**
 * Rewrites every relation use of a renamed name; see {@link RelationRenamePlugin}.
 * Each relation slot (column qualifier, CTE name, FROM/JOIN item) renames its
 * own table name, so {@link transformTable} only sees table names in
 * expressions.
 */
class RelationRenameTransformer extends ClickHouseOperationNodeTransformer {
  /** Per select being transformed, innermost last: whether it is a result select. */
  private readonly aliasing: boolean[] = [];

  constructor(
    private readonly renames: ReadonlyMap<string, string>,
    /** The query's CTE names: a bare FROM/JOIN name is a CTE read only if listed. */
    private readonly ctes: ReadonlySet<string>,
    /** The selects whose bare columns get an alias; see {@link resultSelects}. */
    private readonly results: ReadonlySet<SelectQueryNode>,
  ) {
    super();
  }

  protected override transformSelectQuery(
    node: SelectQueryNode,
    queryId?: QueryId,
  ): SelectQueryNode {
    this.aliasing.push(this.results.has(node));
    try {
      return super.transformSelectQuery(node, queryId);
    } finally {
      this.aliasing.pop();
    }
  }

  /**
   * A renamed relation read as a bare name in an expression (`toJSONString(t)`)
   * throws: once `t` is `__lf_t`, a bare `t` would read the output alias.
   */
  protected override transformTable(
    node: TableNode,
    queryId?: QueryId,
  ): TableNode {
    if (this.freshFor(node)) {
      const name = node.table.identifier.name;
      throw new UnscopedRelationError(
        `Relation "${name}" is read as a bare name in an expression, and a select-list alias is also named "${name}": ClickHouse would read the alias. Read a column of the relation, or choose another alias.`,
      );
    }
    return super.transformTable(node, queryId);
  }

  /**
   * A bare column of a result select keeps its name as alias:
   * `s.id` → `__lf_s.id as id`.
   */
  protected override transformSelection(
    node: SelectionNode,
    queryId?: QueryId,
  ): SelectionNode {
    const transformed = super.transformSelection(node, queryId);
    const column = bareColumnName(node.selection);
    if (column === undefined || !this.aliasing.at(-1)) return transformed;
    return Object.freeze({
      ...transformed,
      selection: AliasNode.create(
        transformed.selection,
        IdentifierNode.create(column),
      ),
    });
  }

  /** `r.col`, `r.*`, and the reference `sql.ref("r.col")` holds. */
  protected override transformReference(
    node: ReferenceNode,
    queryId?: QueryId,
  ): ReferenceNode {
    const fresh = node.table && this.freshFor(node.table);
    return Object.freeze({
      ...node,
      column: this.transformNode(node.column, queryId),
      table: fresh ? TableNode.create(fresh) : node.table,
    });
  }

  /** `with x as (…)` → `with __lf_x as (…)`. */
  protected override transformCommonTableExpressionName(
    node: CommonTableExpressionNameNode,
    queryId?: QueryId,
  ): CommonTableExpressionNameNode {
    const fresh = this.freshForCte(node.table);
    return Object.freeze({
      ...node,
      table: fresh ? TableNode.create(fresh) : node.table,
      columns: this.transformNodeList(node.columns, queryId),
    });
  }

  protected override transformFrom(
    node: FromNode,
    queryId?: QueryId,
  ): FromNode {
    return Object.freeze({
      ...node,
      froms: Object.freeze(
        node.froms.map((item) => this.renameRelation(item, queryId)),
      ),
    });
  }

  protected override transformJoin(
    node: JoinNode,
    queryId?: QueryId,
  ): JoinNode {
    return Object.freeze({
      ...node,
      table: this.renameRelation(node.table, queryId),
      on: node.on && this.transformNode(node.on, queryId),
    });
  }

  /**
   * One FROM/JOIN item with its relation name renamed:
   * - `(…) as r`, `traces as r final` → `… as __lf_r`, FINAL kept;
   * - `traces`, a registry table → `traces as __lf_traces`;
   * - `x` or `x as y`, a CTE read → `__lf_x` or `__lf_x as y`.
   */
  private renameRelation(
    item: OperationNode,
    queryId?: QueryId,
  ): OperationNode {
    if (FinalTableNode.is(item)) {
      return finalTable(this.renameRelation(unwrapFinalTable(item), queryId));
    }
    if (AliasNode.is(item)) {
      const fresh = IdentifierNode.is(item.alias)
        ? this.renames.get(item.alias.name)
        : undefined;
      return AliasNode.create(
        this.renameSource(item.node, queryId),
        fresh ? IdentifierNode.create(fresh) : item.alias,
      );
    }
    if (TableNode.is(item) && REGISTRY_TABLES.has(item.table.identifier.name)) {
      const fresh = this.freshFor(item);
      return fresh
        ? AliasNode.create(item, IdentifierNode.create(fresh))
        : item;
    }
    return this.renameSource(item, queryId);
  }

  /**
   * What a FROM/JOIN item reads: a CTE read `x` → `__lf_x`, a subquery
   * transformed, any other table name as written. An unknown name stays too,
   * so the error that rejects it names what the author wrote.
   */
  private renameSource(
    source: OperationNode,
    queryId?: QueryId,
  ): OperationNode {
    if (!TableNode.is(source)) return this.transformNode(source, queryId);
    if (!this.ctes.has(source.table.identifier.name)) return source;
    const fresh = this.freshForCte(source);
    return fresh ? TableNode.create(fresh) : source;
  }

  /** The fresh name of an unqualified relation name, if it is renamed. */
  private freshFor(table: TableNode): string | undefined {
    if (table.table.schema) return undefined;
    return this.renames.get(table.table.identifier.name);
  }

  /**
   * {@link freshFor} for a CTE name or read. A registry table name keeps its
   * meaning: `CteNamePlugin` rejects a CTE named like one.
   */
  private freshForCte(table: TableNode): string | undefined {
    if (REGISTRY_TABLES.has(table.table.identifier.name)) return undefined;
    return this.freshFor(table);
  }
}
