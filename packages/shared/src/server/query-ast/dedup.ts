/**
 * Lowers `dedup(tables, mode)`, for each FROM or JOIN item of a named table:
 * - `"final"`: the item becomes `<item> final`;
 * - `"latest"`: the item becomes a subquery that keeps the latest version of
 *   each row, so the caller's select (its WHERE, ON, aggregates, ARRAY JOIN,
 *   LIMIT BY) runs on collapsed rows.
 *
 * `withoutDedup` needs no lowering.
 *
 * `"latest"` on `from scores as s … where s.value > {p}` emits three steps
 * (key and version are the registry's `latest` in `schema.ts`; tenancy adds
 * `project_id` to both generated selects afterwards):
 *
 *     from (
 *       select s.id, s.environment, …  -- every scores column in schema.ts
 *       from scores as s
 *       -- 1. seek: the keys with some version passing the copied conjuncts
 *       where (toDate(s.timestamp), s.name, s.id) in (
 *         select distinct toDate(s.timestamp) as key_1, s.name, s.id
 *         from scores as s
 *         where s.value > {p}
 *       )
 *       -- 2. collapse: the newest version of each of those keys
 *       order by s.event_ts desc
 *       limit 1 by toDate(s.timestamp), s.name, s.id
 *     ) as s
 *     -- 3. filter: the caller's WHERE, unchanged
 *     where s.value > {p}
 *
 * The seek is the `in (select distinct <key> …)` lookup: it picks the keys
 * worth collapsing, cheaply, because the indexes prune it. The legacy scores
 * repository uses the same name and shape ("Selective seek" in `scores.ts`).
 *
 * Why this returns FINAL's rows: the seek keeps a superset of the keys whose
 * newest version passes the filter, step 2 collapses them, and step 3
 * filters the collapsed rows, so the result is collapse-then-filter's while
 * the indexes still prune the seek. Only conjuncts that cannot break that
 * are copied ({@link seekSafeConjuncts}, {@link readsOnly}). Where it still
 * differs from FINAL:
 * - a version tie (two versions of one key with the same version value):
 *   FINAL keeps the row inserted last, `"latest"` either one;
 * - `is_deleted = 1` is ignored (nothing writes it);
 * - a copied conjunct that throws on an old version throws here;
 * - an item with no conjunct of its own seeks every key of the project.
 *
 * Runs after `dedupChoice.ts`, which rejects an entry on a table the select
 * does not read or names in two modes, and `"latest"` on one that declares no
 * key. Runs before tenancy, which scopes the generated selects like any
 * other.
 */
import {
  AliasNode,
  AndNode,
  BinaryOperationNode,
  ColumnNode,
  FromNode,
  FunctionNode,
  IdentifierNode,
  OperatorNode,
  OrderByItemNode,
  OrderByNode,
  ParensNode,
  RawNode,
  ReferenceNode,
  SelectModifierNode,
  SelectQueryNode,
  SelectionNode,
  TableNode,
  TupleNode,
  ValueNode,
  WhereNode,
  type JoinNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import {
  DedupNode,
  finalTable,
  LimitByNode,
  bracketForAnd,
  needsBracketsUnderAnd,
  walkNodes,
  type ClickHouseSelectQueryNode,
  type DedupEntry,
} from "./nodes";
import { describeRelation } from "./relations";
import { DEDUP_SPECS, TABLE_COLUMN_TYPES, type LatestKeyItem } from "./schema";
import {
  ClickHouseOperationNodeTransformer,
  SelectRewriteTransformer,
} from "./transformer";

/** A table's `latest` declaration (`schema.ts`). */
type LatestSpec = { key: readonly LatestKeyItem[]; version: string };

export class DedupLoweringPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    return new DedupLoweringTransformer().transformNode(args.node);
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

class DedupLoweringTransformer extends SelectRewriteTransformer {
  protected rewriteSelect(
    node: ClickHouseSelectQueryNode,
  ): ClickHouseSelectQueryNode {
    return lowerSelect(node);
  }
}

/**
 * Lowers this select's `final` and `latest` entries and drops them; returns a
 * select without one unchanged. Every FROM and JOIN item of a table named in
 * a `final` entry becomes `<item> final` ({@link finalItem}), and of one named
 * in a `latest` entry the latest-version subquery ({@link latestItem}), whose
 * seek gets the conjuncts {@link seekSafeConjuncts} allows for its position.
 */
function lowerSelect(
  node: ClickHouseSelectQueryNode,
): ClickHouseSelectQueryNode {
  const entries = node.dedup?.entries ?? [];
  const tablesWithMode = (mode: DedupEntry["mode"]) =>
    new Set(
      entries.filter((entry) => entry.mode === mode).map(({ table }) => table),
    );
  const final = tablesWithMode("final");
  const latest = tablesWithMode("latest");
  if (final.size === 0 && latest.size === 0) return node;

  const joins = node.joins ?? [];
  const where = conjuncts(node.where?.where);
  const lower = (item: OperationNode, seekSafe: () => OperationNode[]) =>
    finalItem(item, final) ?? latestItem(item, latest, seekSafe());
  const froms = (node.from?.froms ?? []).map((item) =>
    lower(item, () => seekSafeConjuncts(where, joins)),
  );
  const loweredJoins = joins.map((join, index) => {
    const table = lower(join.table, () =>
      seekSafeConjuncts(where, joins.slice(index + 1), join),
    );
    return table === join.table ? join : { ...join, table };
  });
  const rest = entries.filter(({ mode }) => mode === "none");
  // This pass consumes the `final`/`latest` entries; `withoutDedup` entries
  // stay on the select and emit no SQL.
  return {
    ...node,
    ...(node.from ? { from: FromNode.create(froms) } : {}),
    ...(joins.length > 0 ? { joins: loweredJoins } : {}),
    dedup: rest.length > 0 ? DedupNode.create(rest) : undefined,
  };
}

/**
 * Returns the conjuncts one item's seek may copy without changing the
 * result: its own ON's for an inner or left join, plus the WHERE's when no
 * join can null-extend the item.
 *
 * The seek drops keys. Under a join that can null-extend the item, a dropped
 * key does not drop the row: it comes back null-extended, with column
 * defaults, which a WHERE conjunct may pass. An ON conjunct only decides
 * which rows match, so dropping a key it rejects changes nothing. With one
 * score s1 of trace t1, value 0.9:
 *
 *     traces as t left join scores as s on s.trace_id = t.id where s.value < 0.5
 *     FINAL:         t1 joins s1, 0.9 < 0.5 fails → no row
 *     WHERE copied:  the seek drops s1, t1 joins nothing, value 0 < 0.5 → one row
 *
 * Works on one select; the pass calls it for every select, nested or not.
 * A select's joins are a flat chain, `a join b join c` = `((a join b) join
 * c)`, so a join can null-extend only its own item or everything before it.
 *
 * @param where the select's WHERE, split into conjuncts
 * @param joinsAfter the joins that follow the item in the chain: for `a` in
 *   `a join b join c`, `[join b, join c]`; for `b`, `[join c]`
 * @param join the item's own join; absent for the FROM item
 */
function seekSafeConjuncts(
  where: OperationNode[],
  joinsAfter: ReadonlyArray<JoinNode>,
  join?: JoinNode,
): OperationNode[] {
  // A RIGHT or FULL join null-extends the items before it; a LEFT or FULL
  // join its own item.
  const keptByOwnJoin =
    join === undefined || ["InnerJoin", "RightJoin"].includes(join.joinType);
  const keptByJoinsAfter = joinsAfter.every(({ joinType }) =>
    ["InnerJoin", "LeftJoin"].includes(joinType),
  );
  // A RIGHT or FULL join's ON keeps an unmatched item row; an INNER or LEFT
  // join's ON only drops matches.
  const on =
    join !== undefined && ["InnerJoin", "LeftJoin"].includes(join.joinType)
      ? conjuncts(join.on?.on)
      : [];
  return [...(keptByOwnJoin && keptByJoinsAfter ? where : []), ...on];
}

/**
 * The top-level AND operands of `condition`: `a and (b or c)` → `[a, (b or
 * c)]`. An AND that compiles flat around an OR (`a and b or c` reads
 * `(a and b) or c`) is one conjunct, whole.
 */
function conjuncts(condition: OperationNode | undefined): OperationNode[] {
  if (condition === undefined) return [];
  if (ParensNode.is(condition) && AndNode.is(condition.node)) {
    return conjuncts(condition.node);
  }
  if (AndNode.is(condition) && !needsBracketsUnderAnd(condition)) {
    return [...conjuncts(condition.left), ...conjuncts(condition.right)];
  }
  return [condition];
}

/**
 * Returns `item` replaced by a subquery holding only the newest version of
 * each row when its table is in `latest`, else `item` unchanged. The
 * subquery keeps the item's alias, so the caller's `s.value` still resolves:
 *
 *     scores as s  →  (select s.id, … from scores as s … limit 1 by …) as s
 *     traces as t  →  traces as t  (unchanged: this select states no
 *                                    `latest` for traces)
 *
 * `seekSafe` are the {@link seekSafeConjuncts}; only those that read this
 * item alone ({@link readsOnly}) go into the seek.
 */
function latestItem(
  item: OperationNode,
  latest: ReadonlySet<string>,
  seekSafe: OperationNode[],
): OperationNode {
  const relation = describeRelation(item);
  const table = relation.table?.table.identifier.name;
  if (table === undefined || !latest.has(table)) return item;
  const spec = latestSpec(table);
  const qualifier = relation.alias ?? table;
  const seek = seekSafe.filter((conjunct) => readsOnly(conjunct, qualifier));
  return AliasNode.create(
    latestSelect(item, qualifier, latestColumns(table), spec, seek),
    IdentifierNode.create(qualifier),
  );
}

/**
 * `table`'s `latest` declaration. Throws when it has none. A compile never
 * gets here, since the dedup choice pass runs first and rejects that entry;
 * a test that applies this pass alone can.
 */
function latestSpec(table: string): LatestSpec {
  const spec = DEDUP_SPECS[table];
  if (spec?.strategy !== "perRead" || !spec.latest) {
    throw new QueryCompileError(
      `dedup(["${table}"], "latest") names a table with no latest key, which DedupChoicePlugin rejects first: compile through compileClickhouseQuery, which runs it.`,
    );
  }
  return spec.latest;
}

/**
 * The columns the `"latest"` subquery outputs: every column `schema.ts`
 * declares for `table`, in declaration order. An unmodeled column
 * (`UNMODELED_COLUMNS`) is not among them, so an outer reference to one fails
 * in ClickHouse as an unknown identifier. `table` is one {@link latestSpec}
 * accepted, so `schema.ts` declares its columns.
 */
function latestColumns(table: string): string[] {
  return Object.keys(TABLE_COLUMN_TYPES[table]);
}

/**
 * `<item> final` when `item` reads a table in `final`; `undefined` for any
 * other item, which the `latest` lowering then gets.
 */
function finalItem(
  item: OperationNode,
  final: ReadonlySet<string>,
): OperationNode | undefined {
  const table = describeRelation(item).table?.table.identifier.name;
  return table !== undefined && final.has(table) ? finalTable(item) : undefined;
}

/**
 * True when the seek may copy `conjunct`: every column reference is
 * `<qualifier>.<column>` and it holds no subquery. A false conjunct still
 * filters in the caller's WHERE or ON; only the seek goes without it. A bare
 * name may bind to a select or ARRAY JOIN alias or another relation's
 * column, and inside a subquery `<qualifier>` may name the subquery's own
 * relation.
 */
function readsOnly(conjunct: OperationNode, qualifier: string): boolean {
  let only = true;
  walkNodes(conjunct, (node) => {
    if (!only) return false;
    if (SelectQueryNode.is(node)) {
      only = false;
      return false;
    }
    if (!ReferenceNode.is(node)) return true;
    only = node.table?.table.identifier.name === qualifier;
    return false;
  });
  return only;
}

/**
 * The latest version of each key of `item`'s table, among the keys with some
 * version that passes `seek`:
 *
 *     select <q>.<column>, … from <item>
 *     where (<key>) in (select distinct <key> from <item> where <seek>)
 *     order by <q>.<version> desc
 *     limit 1 by <key>
 *
 * @param item the caller's FROM or JOIN item, e.g. `scores as s`
 * @param qualifier the name the caller refers to the item by: its alias, or
 *   its table name when it has none (`s`)
 * @param columns the columns it outputs, as `<q>.<column>`
 * @param spec the table's key and version column from `schema.ts`
 * @param seek conjuncts that read only this item, e.g. `s.value > 1`; none
 *   means the seek reads every key of the project
 */
function latestSelect(
  item: OperationNode,
  qualifier: string,
  columns: readonly string[],
  spec: LatestSpec,
  seek: OperationNode[],
): ClickHouseSelectQueryNode {
  const key = () => spec.key.map((part) => keyExpression(qualifier, part));
  const seekSelect: ClickHouseSelectQueryNode = {
    kind: "SelectQueryNode",
    from: FromNode.create([copy(item)]),
    selections: key().map((expression, index) =>
      SelectionNode.create(
        ReferenceNode.is(expression)
          ? expression
          : AliasNode.create(
              expression,
              IdentifierNode.create(`key_${index + 1}`),
            ),
      ),
    ),
    frontModifiers: [SelectModifierNode.create("Distinct")],
    ...(seek.length > 0
      ? { where: WhereNode.create(andAll(seek.map(copy))) }
      : {}),
  };
  const keyParts = key();
  return {
    kind: "SelectQueryNode",
    from: FromNode.create([item]),
    selections: columns.map((name) =>
      SelectionNode.create(column(qualifier, name)),
    ),
    where: WhereNode.create(
      BinaryOperationNode.create(
        keyParts.length === 1 ? keyParts[0] : TupleNode.create(keyParts),
        OperatorNode.create("in"),
        seekSelect,
      ),
    ),
    orderBy: OrderByNode.create([
      OrderByItemNode.create(
        column(qualifier, spec.version),
        RawNode.createWithSql("desc"),
      ),
    ]),
    limitBy: LimitByNode.create(ValueNode.createImmediate(1), key()),
  };
}

/** `<q>.<column>`, or `toDate(<q>.<column>)` for a `{ toDate }` item. */
function keyExpression(qualifier: string, part: LatestKeyItem): OperationNode {
  return typeof part === "string"
    ? column(qualifier, part)
    : FunctionNode.create("toDate", [column(qualifier, part.toDate)]);
}

/** `<q>.<name>`, never bare: a bare name can bind to a select alias. */
function column(qualifier: string, name: string): ReferenceNode {
  return ReferenceNode.create(
    ColumnNode.create(name),
    TableNode.create(qualifier),
  );
}

/** `a and b and c`, each operand bracketed where an AND would rebind it. */
function andAll(operands: OperationNode[]): OperationNode {
  return operands
    .map(bracketForAnd)
    .reduce((left, right) => AndNode.create(left, right));
}

/** A fresh copy of `node`, so no node object sits in two places. */
function copy<T extends OperationNode>(node: T): T {
  return new ClickHouseOperationNodeTransformer().transformNode(node);
}
