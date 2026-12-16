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
 *       select *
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
 * Why this returns FINAL's rows: the seek keeps a superset of the keys whose
 * newest version passes the filter, step 2 collapses them, and step 3
 * filters the collapsed rows, so the result is collapse-then-filter's while
 * the indexes still prune the seek. Only conjuncts that cannot break that
 * are copied ({@link seekCandidates}, {@link readsOnly}). Where it still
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
  type JoinType,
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
import { DEDUP_SPECS, type LatestKeyItem } from "./schema";
import {
  ClickHouseOperationNodeTransformer,
  SelectRewriteTransformer,
} from "./transformer";

/** A table's `latest` declaration (`schema.ts`). */
type LatestSpec = { key: readonly LatestKeyItem[]; version: string };

/**
 * Which side of a join can be null-extended (an unmatched row filled with
 * column defaults). In `a <join> b`, `b` is the item the join call adds
 * (`.leftJoin("scores as s", …)`), so the joined item is always the right
 * side, and the FROM item and every earlier join item are its left side:
 *
 *     join type   left side         right side (the joined item)
 *     inner       real rows only    real rows only
 *     left        real rows only    null-extended when unmatched
 *     right       null-extended     real rows only
 *     full        null-extended     null-extended
 *
 * `KEEPS_LEFT_ROWS` holds the types whose left column reads "real rows
 * only", `KEEPS_JOINED_ROWS` those whose right column does. A type in
 * neither (cross, the lateral and apply joins) counts as null-extending,
 * which only costs the seek some pruning.
 */
const KEEPS_LEFT_ROWS: ReadonlySet<JoinType> = new Set([
  "InnerJoin",
  "LeftJoin",
]);

const KEEPS_JOINED_ROWS: ReadonlySet<JoinType> = new Set([
  "InnerJoin",
  "RightJoin",
]);

/**
 * Join types whose ON only drops matches of the joined item, never keeps an
 * unmatched one, so an ON conjunct on that item may narrow its seek.
 */
const ON_DROPS_JOINED_ROWS: ReadonlySet<JoinType> = new Set([
  "InnerJoin",
  "LeftJoin",
]);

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
 * seek gets the conjuncts {@link seekCandidates} allows for its position.
 */
function lowerSelect(
  node: ClickHouseSelectQueryNode,
): ClickHouseSelectQueryNode {
  const entries = node.dedup?.entries ?? [];
  const tablesIn = (mode: DedupEntry["mode"]) =>
    new Set(
      entries.filter((entry) => entry.mode === mode).map(({ table }) => table),
    );
  const final = tablesIn("final");
  const latest = tablesIn("latest");
  if (final.size === 0 && latest.size === 0) return node;

  const joins = node.joins ?? [];
  const where = conjuncts(node.where?.where);
  const lower = (item: OperationNode, candidates: () => OperationNode[]) =>
    finalItem(item, final) ?? latestItem(item, latest, candidates());
  const froms = (node.from?.froms ?? []).map((item) =>
    lower(item, () => seekCandidates(where, joins)),
  );
  const loweredJoins = joins.map((join, index) => {
    const table = lower(join.table, () =>
      seekCandidates(where, joins.slice(index + 1), join),
    );
    return table === join.table ? join : { ...join, table };
  });
  const rest = entries.filter(({ mode }) => mode === "none");
  return {
    ...node,
    ...(node.from ? { from: FromNode.create(froms) } : {}),
    ...(joins.length > 0 ? { joins: loweredJoins } : {}),
    dedup: rest.length > 0 ? DedupNode.create(rest) : undefined,
  };
}

/**
 * The conjuncts that may narrow an item's seek:
 * - the WHERE's, only if no join can null-extend the item: its own join is
 *   inner or right (it is that join's right side) and every later join is
 *   inner or left (it is on their left side). A WHERE conjunct can hold on
 *   the defaults of a null-extended row: in `traces as t left join scores as
 *   s … where s.value < 1`, a narrowed seek drops every score of a trace
 *   whose scores are all ≥ 1, the trace comes back null-extended with
 *   `s.value` 0, and passes, where FINAL drops it;
 * - its own ON's, for an inner or left join.
 *
 * `later` is the joins after the item; `join` the item's own join, absent
 * for a FROM item.
 */
function seekCandidates(
  where: OperationNode[],
  later: ReadonlyArray<JoinNode>,
  join?: JoinNode,
): OperationNode[] {
  const keptByOwnJoin =
    join === undefined || KEEPS_JOINED_ROWS.has(join.joinType);
  const keptByLater = later.every(({ joinType }) =>
    KEEPS_LEFT_ROWS.has(joinType),
  );
  const on =
    join !== undefined && ON_DROPS_JOINED_ROWS.has(join.joinType)
      ? conjuncts(join.on?.on)
      : [];
  return [...(keptByOwnJoin && keptByLater ? where : []), ...on];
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
 * `item` as `(<latest select>) as <alias>` when it reads a table in
 * `latest`; any other item unchanged. The alias is the item's, or its table
 * name, so the caller's references keep resolving.
 */
function latestItem(
  item: OperationNode,
  latest: ReadonlySet<string>,
  candidates: OperationNode[],
): OperationNode {
  const relation = describeRelation(item);
  const table = relation.table?.table.identifier.name;
  if (table === undefined || !latest.has(table)) return item;
  const spec = latestSpec(table);
  const qualifier = relation.alias ?? table;
  const seek = candidates.filter((conjunct) => readsOnly(conjunct, qualifier));
  return AliasNode.create(
    latestSelect(item, qualifier, spec, seek),
    IdentifierNode.create(qualifier),
  );
}

/**
 * `table`'s `latest` declaration. Throws when it has none or is not
 * `perRead`, which `dedupChoice.ts` rejects before this pass runs, so only a
 * pass run alone gets here.
 */
function latestSpec(table: string): LatestSpec {
  const spec = DEDUP_SPECS[table];
  if (spec?.strategy !== "perRead" || !spec.latest) {
    throw new QueryCompileError(
      `dedup(["${table}"], "latest") reached the lowering on an item it cannot wrap; compile through compileClickhouseQuery.`,
    );
  }
  return spec.latest;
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
 * True when `conjunct` reads this item's row and nothing else: every column
 * reference is `<qualifier>.<column>`, and it holds no subquery. A bare name
 * may bind to a select or ARRAY JOIN alias, or to another relation's column;
 * inside a subquery, `<qualifier>.<column>` may name the subquery's own
 * relation or, correlated, this item's.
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
 *     select * from <item>
 *     where (<key>) in (select distinct <key> from <item> where <seek>)
 *     order by <q>.<version> desc
 *     limit 1 by <key>
 */
function latestSelect(
  item: OperationNode,
  qualifier: string,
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
    selections: [SelectionNode.createSelectAll()],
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
