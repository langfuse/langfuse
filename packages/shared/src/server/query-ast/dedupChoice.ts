import {
  SelectQueryNode,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import {
  walkNodes,
  type ClickHouseSelectQueryNode,
  type DedupEntry,
} from "./nodes";
import { selectRelations, type Relation } from "./relations";
import { DEDUP_SPECS } from "./schema";

/**
 * Makes every read of a `perRead` table (`schema.ts`: traces, observations,
 * scores, the topic tables, all ReplacingMergeTree) state how it treats row
 * versions, so a read that forgets FINAL fails to compile instead of
 * returning old versions too. A FROM or JOIN item of a `perRead` table
 * states its choice by an entry in its select's `DedupNode` (`nodes.ts`):
 * - `final` or `latest`, from `dedup(tables, mode)`, which `dedup.ts`
 *   lowers next;
 * - `none`, from `withoutDedup(tables, reason)`.
 *
 * A caller's own LIMIT BY states nothing.
 *
 * Every select of the tree is checked on its own: CTE and view bodies, FROM,
 * IN and scalar subqueries, union operands. A subquery or CTE item is not a
 * table and is skipped; its own select is checked where it is written.
 *
 * Rejects (`QueryCompileError`) an unstated item, and an entry
 * ({@link assertEntryValid}) that cannot mean what it says.
 *
 * Checks only: the tree comes back unchanged. Runs before tenancy, so the
 * items it reads are the caller's, not the subqueries `dedup.ts` builds.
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
 * - throws on the first invalid entry ({@link assertEntryValid});
 * - skips an item that is a subquery or CTE, or a table not `perRead`;
 * - accepts a `perRead` item named in an entry;
 * - throws on any other `perRead` item.
 */
function assertDedupStated(node: ClickHouseSelectQueryNode): void {
  const relations = selectRelations(node);
  const entries = node.dedup?.entries ?? [];
  for (const entry of entries) {
    assertEntryValid(entry, entries, relations);
  }
  const stated = new Set(entries.map(({ table }) => table));
  for (const relation of relations) {
    const table = tableName(relation);
    if (table === undefined || DEDUP_SPECS[table]?.strategy !== "perRead") {
      continue;
    }
    if (stated.has(table)) continue;
    throw new QueryCompileError(
      unstatedMessage(table, relation.alias, node.limitBy !== undefined),
    );
  }
}

/**
 * Throws when one entry cannot mean what it says:
 * - a `none` entry with a blank reason;
 * - a table that is not `perRead`, or, for `latest`, one with no `latest`
 *   key (reached through a cast; the parameter types reject both);
 * - a table this select does not read;
 * - a table another entry of this select names with another mode.
 */
function assertEntryValid(
  entry: DedupEntry,
  entries: ReadonlyArray<DedupEntry>,
  relations: Relation[],
): void {
  const { table } = entry;
  const call = statement(entry);
  if (entry.mode === "none" && entry.reason.trim() === "") {
    throw new QueryCompileError(
      `${call} needs a reason: say why this read may see each row's old versions.`,
    );
  }
  const spec = DEDUP_SPECS[table];
  if (spec?.strategy !== "perRead") {
    throw new QueryCompileError(
      `${call} names ${table}, whose dedup is ${spec?.strategy ?? "undeclared"}, not perRead: only a perRead table's reads choose their dedup. Remove it.`,
    );
  }
  if (entry.mode === "latest" && spec.latest === undefined) {
    throw new QueryCompileError(
      `${call} names ${table}, which declares no latest key in schema.ts: use dedup(["${table}"], "final") or withoutDedup.`,
    );
  }
  if (!relations.some((relation) => tableName(relation) === table)) {
    throw new QueryCompileError(
      `${call} names ${table}, which this select does not read: call it on the select whose FROM or JOIN reads ${table}.`,
    );
  }
  const other = entries.find(
    (candidate) => candidate.table === table && candidate.mode !== entry.mode,
  );
  if (other) {
    throw new QueryCompileError(
      `${table} is named by both ${call} and ${statement(other)} on this select: state one dedup per table.`,
    );
  }
}

/** The call that records `entry`: `dedup(["scores"], "final")`. */
function statement(entry: DedupEntry): string {
  return entry.mode === "none"
    ? `withoutDedup(["${entry.table}"], …)`
    : `dedup(["${entry.table}"], "${entry.mode}")`;
}

function tableName(relation: Relation): string | undefined {
  return relation.table?.table.identifier.name;
}

/**
 * The error for an unstated read of `table`, with the fixes the table
 * accepts. `hasLimitBy`: the select has a caller LIMIT BY, which the message
 * says does not count.
 */
function unstatedMessage(
  table: string,
  alias: string | undefined,
  hasLimitBy: boolean,
): string {
  const item = alias ? `${table} as ${alias}` : table;
  const latest =
    DEDUP_SPECS[table]?.strategy === "perRead" &&
    DEDUP_SPECS[table].latest !== undefined;
  const fixes = [
    `.$call(dedup(["${table}"], "final"))`,
    ...(latest ? [`.$call(dedup(["${table}"], "latest"))`] : []),
    `.$call(withoutDedup(["${table}"], "<why old versions are fine here>"))`,
  ];
  return [
    `This select reads ${item} without stating its dedup. ${table} is a ReplacingMergeTree whose reads choose their dedup (perRead in schema.ts), so the read may return each row's old versions too.`,
    ...(hasLimitBy
      ? [`Its LIMIT BY states no dedup; dedup(…, "latest") collapses versions.`]
      : []),
    `State one on this select: ${fixes.join(", or ")}.`,
  ].join(" ");
}
