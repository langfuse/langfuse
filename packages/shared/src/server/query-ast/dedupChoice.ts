import {
  SelectQueryNode,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import {
  FinalTableNode,
  walkNodes,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import { selectRelations, type Relation } from "./relations";
import { DEDUP_SPECS } from "./schema";

/**
 * Makes every read of a `perRead` table (`schema.ts`: traces, observations,
 * scores, the topic tables, all ReplacingMergeTree) state how it treats row
 * versions, so a read that forgets FINAL fails to compile instead of
 * returning old versions too. A FROM or JOIN item of a `perRead` table
 * states its choice by one of:
 * - FINAL (`useFinal`);
 * - a LIMIT BY on a select whose only relation it is (no JOIN, so the LIMIT
 *   BY collapses that table);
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
 *   under a LIMIT BY of a select with no other relation;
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
    if (table === undefined || DEDUP_SPECS[table]?.strategy !== "perRead") {
      continue;
    }
    if (FinalTableNode.is(relation.node) || overridden.has(table)) continue;
    // `select … from scores limit 1 by id`: the LIMIT BY collapses scores.
    if (node.limitBy && relations.length === 1) continue;
    throw new QueryCompileError(
      unstatedMessage(table, relation.alias, node.limitBy !== undefined),
    );
  }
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
 * The error for an unstated read of `table`. `hasLimitBy` is set when the
 * select has a LIMIT BY that does not count because it reads more than
 * `table`; the message then says so.
 */
function unstatedMessage(
  table: string,
  alias: string | undefined,
  hasLimitBy: boolean,
): string {
  const item = alias ? `${table} as ${alias}` : table;
  return [
    `This select reads ${item} without stating its dedup. ${table} is a ReplacingMergeTree whose reads choose their dedup (perRead in schema.ts), so the read may return each row's old versions too.`,
    ...(hasLimitBy
      ? [
          `Its LIMIT BY does not count: this select reads more than ${table}, so the LIMIT BY collapses the joined rows, not ${table}'s versions.`,
        ]
      : []),
    `State one on this select: .$call(useFinal(["${table}"])), a LIMIT BY on a select that reads only ${table}, or .$call(withoutDedup(["${table}"], "<why old versions are fine here>")).`,
  ].join(" ");
}
