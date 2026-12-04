import {
  ColumnNode,
  ReferenceNode,
  SelectModifierNode,
  SelectQueryNode,
  ValueNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import {
  FinalTableNode,
  walkNodes,
  type ClickHouseSelectQueryNode,
  type LimitByNode,
} from "./nodes";
import { isDescending } from "./dedup";
import { selectRelations, type Relation } from "./relations";
import { DEDUP_SPECS, type DedupSpec } from "./schema";

/**
 * Makes every read of a `perRead` table (`schema.ts`: traces, observations,
 * scores, the topic tables, all ReplacingMergeTree) state how it treats row
 * versions, so a read that forgets FINAL fails to compile instead of
 * returning old versions too. A FROM or JOIN item of a `perRead` table
 * states its choice by one of:
 * - FINAL (`useFinal`);
 * - a `LIMIT 1 BY` that collapses that table: the select reads only it (no
 *   JOIN), has no GROUP BY or DISTINCT, its ORDER BY leads with the table's
 *   `version` descending, and the LIMIT BY columns include every column of
 *   one of its `keys` (`schema.ts`). The pass adds no ORDER BY;
 * - an entry in its select's `withoutDedup(tables, reason)`.
 *
 * Every select of the tree is checked on its own: CTE and view bodies, FROM,
 * IN and scalar subqueries, union operands. A subquery or CTE item is not a
 * table and is skipped; its own select is checked where it is written.
 *
 * Rejects (`QueryCompileError`) an unstated item, and a `withoutDedup` entry
 * with a blank reason, on a table not declared `perRead`, on a table its
 * select does not read, or on a table its select reads with FINAL.
 *
 * Checks only: the tree comes back unchanged, so the tenancy stamp survives.
 * Runs after tenancy, which has already rejected comma FROMs, join types and
 * relation kinds no pass reads.
 */
export class DedupChoicePlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    walkNodes(args.node, (node) => {
      if (SelectQueryNode.is(node)) assertDedupStated(node);
    });
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/**
 * Checks one select's own FROM and JOIN items, not its subqueries:
 * - throws on the first invalid `withoutDedup` entry (`assertOverrideValid`);
 * - skips an item that is a subquery or CTE, or a table not `perRead`;
 * - accepts a `perRead` item read with FINAL, named in `withoutDedup`, or
 *   under a LIMIT BY that collapses it (`limitByCollapseGap`);
 * - throws on any other `perRead` item.
 */
function assertDedupStated(node: ClickHouseSelectQueryNode): void {
  const relations = selectRelations(node);
  const overrides = node.withoutDedup?.overrides ?? [];
  for (const override of overrides) {
    assertOverrideValid(override, relations);
  }
  const overridden = new Set(overrides.map(({ table }) => table));
  for (const relation of relations) {
    const table = tableName(relation);
    const spec = table === undefined ? undefined : DEDUP_SPECS[table];
    if (table === undefined || spec?.strategy !== "perRead") continue;
    if (FinalTableNode.is(relation.node) || overridden.has(table)) continue;
    const limitByGap = node.limitBy
      ? limitByCollapseGap(node, node.limitBy, relations, spec)
      : undefined;
    // `select … from scores order by event_ts desc limit 1 by id`: the
    // LIMIT BY collapses scores.
    if (node.limitBy && limitByGap === undefined) continue;
    throw new QueryCompileError(
      unstatedMessage(table, relation.alias, spec, limitByGap),
    );
  }
}

type PerReadSpec = Extract<DedupSpec, { strategy: "perRead" }>;

/**
 * Why the select's LIMIT BY does not collapse its one table's versions, or
 * `undefined` when it does: `LIMIT 1 BY` on a select reading only that
 * table, with no GROUP BY or DISTINCT (a LIMIT BY there runs on output
 * rows), whose columns include every column of one declared key, under an
 * ORDER BY that leads with the table's version column descending.
 */
function limitByCollapseGap(
  node: ClickHouseSelectQueryNode,
  limitBy: LimitByNode,
  relations: Relation[],
  { keys, version }: PerReadSpec,
): string | undefined {
  const [relation] = relations;
  const table = tableName(relation);
  if (relations.length !== 1) {
    return `this select reads more than ${table}, so the LIMIT BY collapses the joined rows, not ${table}'s versions`;
  }
  if (!(ValueNode.is(limitBy.count) && limitBy.count.value === 1)) {
    return "it keeps more than one row per group; only LIMIT 1 BY keeps one version";
  }
  if (node.groupBy || node.distinctOn || isDistinct(node)) {
    return "it runs on the grouped or DISTINCT output rows, not on the table's rows";
  }
  const columns = new Set(
    limitBy.columns.flatMap((column) => {
      const name = columnOf(column, relation);
      return name === undefined ? [] : [name];
    }),
  );
  if (!keys.some((key) => key.every((column) => columns.has(column)))) {
    return `its columns include no key of ${table}`;
  }
  // Without the version leading the sort, LIMIT 1 BY keeps an arbitrary version.
  const first = node.orderBy?.items[0];
  if (
    first === undefined ||
    columnOf(first.orderBy, relation) !== version ||
    !isDescending(first)
  ) {
    return `its ORDER BY does not lead with ${version} DESC, so it keeps an arbitrary version per key`;
  }
  return undefined;
}

/** `(id)`, or `(a, b) or (c)` for a table with two keys. */
function keyList(keys: readonly (readonly string[])[]): string {
  return keys.map((key) => `(${key.join(", ")})`).join(" or ");
}

/**
 * The column a LIMIT BY item names when it is a plain reference to a column
 * of `relation` (unqualified, or qualified by its alias or table name).
 */
function columnOf(node: OperationNode, relation: Relation): string | undefined {
  if (!ReferenceNode.is(node) || !ColumnNode.is(node.column)) return undefined;
  const qualifier = node.table?.table.identifier.name;
  if (
    qualifier !== undefined &&
    qualifier !== (relation.alias ?? tableName(relation))
  ) {
    return undefined;
  }
  return node.column.column.name;
}

function isDistinct(node: SelectQueryNode): boolean {
  return (
    node.frontModifiers?.some(
      (modifier) =>
        SelectModifierNode.is(modifier) && modifier.modifier === "Distinct",
    ) ?? false
  );
}

/** Throws when one `withoutDedup` entry cannot mean what it says. */
function assertOverrideValid(
  { table, reason }: { table: string; reason: string },
  relations: Relation[],
): void {
  if (reason.trim() === "") {
    throw new QueryCompileError(
      `withoutDedup(["${table}"], …) needs a reason: say why this read may see each row's old versions.`,
    );
  }
  const strategy = DEDUP_SPECS[table]?.strategy;
  if (strategy !== "perRead") {
    throw new QueryCompileError(
      `withoutDedup names ${table}, whose dedup is ${strategy ?? "undeclared"}, not perRead: only a perRead table's reads choose their dedup. Remove it from withoutDedup.`,
    );
  }
  const items = relations.filter((relation) => tableName(relation) === table);
  if (items.length === 0) {
    throw new QueryCompileError(
      `withoutDedup names ${table}, which this select does not read: call it on the select whose FROM or JOIN reads ${table}.`,
    );
  }
  if (items.some((relation) => FinalTableNode.is(relation.node))) {
    throw new QueryCompileError(
      `withoutDedup names ${table}, which this select also reads with FINAL: keep useFinal or withoutDedup, not both.`,
    );
  }
}

function tableName(relation: Relation): string | undefined {
  return relation.table?.table.identifier.name;
}

/**
 * The error for an unstated read of `table`. `limitByGap` is set when the
 * select has a LIMIT BY that does not count; the message then says why.
 */
function unstatedMessage(
  table: string,
  alias: string | undefined,
  { keys, version }: PerReadSpec,
  limitByGap: string | undefined,
): string {
  const item = alias ? `${table} as ${alias}` : table;
  return [
    `This select reads ${item} without stating its dedup. ${table} is a ReplacingMergeTree whose reads choose their dedup (perRead in schema.ts), so the read may return each row's old versions too.`,
    ...(limitByGap ? [`Its LIMIT BY does not count: ${limitByGap}.`] : []),
    `State one on this select: .$call(useFinal(["${table}"])), ORDER BY ${version} DESC with a LIMIT 1 BY over ${keyList(keys)} on a select that reads only ${table} with no GROUP BY or DISTINCT, or .$call(withoutDedup(["${table}"], "<why old versions are fine here>")).`,
  ].join(" ");
}
