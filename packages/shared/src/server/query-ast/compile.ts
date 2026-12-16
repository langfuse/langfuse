// Query-AST compiler entry points: run every compiler pass over a Kysely query
// or condition and render ClickHouse SQL with its binds.

import { isDeepStrictEqual } from "node:util";

import {
  AliasNode,
  createQueryId,
  IdentifierNode,
  ReferenceNode,
  ColumnNode,
  SelectQueryNode,
  type Expression,
  type KyselyPlugin,
  type OperationNode,
  type RootOperationNode,
  type SelectionNode,
  type SelectQueryBuilder,
  type WhereNode,
} from "kysely";

import {
  ClickHouseQueryCompiler,
  type ClickhouseCompileOptions,
} from "./compiler";
import { CteNamePlugin } from "./ctes";
import { DedupLoweringPlugin } from "./dedup";
import { DedupChoicePlugin } from "./dedupChoice";
import { QueryCompileError } from "./errors";
import { EventsTableRoutingPlugin } from "./eventsRouting";
import { PARAM_NAME } from "./extensions";
import { FunctionAllowlistPlugin, assertAllowedCalls } from "./functionGuard";
import { LargeGroupingPlugin } from "./largeGroupings";
import { FinalTableNode, type ClickHouseSelectQueryNode } from "./nodes";
import { DuplicateOutputNamePlugin } from "./outputNames";
import { selectRelations } from "./relations";
import { SchemaReferencePlugin } from "./schemaReferences";
import { NameShadowingPlugin } from "./shadowing";
import {
  TenancyInjectionPlugin,
  assertRelationFree,
  requireProjectId,
} from "./tenancy";

export type { ClickhouseCompileOptions } from "./compiler";

export type CompiledClickhouseQuery = {
  sql: string;
  params: Record<string, unknown>;
};

/**
 * Anything Kysely will give us a SelectQueryNode for, including plugin-wrapped
 * builders. Kept structural so UNION / `$if` chains stay assignable. A delete,
 * update or insert builder is not assignable: the passes scope selects only.
 */
export type ClickhouseCompilable = {
  withPlugin(plugin: KyselyPlugin): ClickhouseCompilable;
  toOperationNode(): SelectQueryNode;
};

/**
 * The choke point: every query that produces ClickHouse SQL compiles here,
 * scoped to exactly one project.
 *
 * Guarantees:
 * - `projectId` is required: omitting it is a type error, and an empty one
 *   (or one passed through an `any` boundary) throws in `requireProjectId`.
 * - Only selects compile.
 * - Two select-list items of one select under one alias are the same
 *   expression (`outputNames.ts`).
 * - CTE names that could mean two relations are rejected (`ctes.ts`), and so
 *   are names ClickHouse would read before a relation's (`shadowing.ts`).
 * - No GROUP BY, DISTINCT, LIMIT BY or PARTITION BY key carries a metadata
 *   value or payload column, unless `options.allowLargeGroupings` is set
 *   (`largeGroupings.ts`).
 * - The logical `events` relation is routed to `events_core` or
 *   `events_full`.
 * - Every read of a `perRead` table (traces, observations, scores, the topic
 *   tables) states its dedup: `dedup(tables, "final" | "latest")` or
 *   `withoutDedup` (`dedupChoice.ts`); `"latest"` is lowered to a
 *   subquery per item (`dedup.ts`).
 * - Tenancy is injected from `projectId`, into the generated subqueries too.
 * - The dialect compiler refuses to emit SQL unless the tenancy pass
 *   identity-stamped the tree (a copied property is not enough).
 *
 * `paramPrefix` names the placeholders (`<prefix>1`, `<prefix>2`, …):
 * - Defaults to `p`; a query compiled on its own keeps the default, since
 *   one AST query numbers all of its placeholders once.
 * - Pass a prefix of its own only to a compile whose SQL is spliced into SQL
 *   that is not on the AST and binds its own parameters.
 * - Merge the params of the spliced parts with {@link mergeClickhouseParams}.
 * - The rules of {@link compileClickhouseCondition} apply: a plain
 *   identifier not ending in a digit.
 *
 * `options` holds opt-ins that are off by default
 * ({@link ClickhouseCompileOptions}).
 */
export function compileClickhouseQuery(
  query: ClickhouseCompilable,
  projectId: string,
  paramPrefix = "p",
  options: ClickhouseCompileOptions = {},
): CompiledClickhouseQuery {
  assertParamPrefix(paramPrefix);
  const stamped = applyCompilerPasses(query, projectId, options);
  const compiler = new ClickHouseQueryCompiler(paramPrefix, options);
  const compiled = compiler.compileQuery(stamped, createQueryId());
  return {
    sql: compiled.sql,
    params: { ...compiler.namedParameters },
  };
}

/**
 * Every compiler pass, in the order it runs. Both entry points apply this
 * list through {@link applyCompilerPasses}, so a pass added here reaches
 * compiled queries and spliced conditions alike. `options` are the opt-ins
 * of {@link compileClickhouseQuery}; {@link compileClickhouseCondition}
 * passes none.
 * @internal
 */
export function compilerPasses(
  projectId: string,
  options: ClickhouseCompileOptions = {},
): KyselyPlugin[] {
  return [
    new SchemaReferencePlugin(),
    new DuplicateOutputNamePlugin(),
    new CteNamePlugin(),
    new NameShadowingPlugin(),
    new FunctionAllowlistPlugin(),
    new LargeGroupingPlugin(options.allowLargeGroupings === true),
    new EventsTableRoutingPlugin(),
    new DedupChoicePlugin(),
    // Before tenancy, which scopes the selects this pass generates.
    new DedupLoweringPlugin(),
    new TenancyInjectionPlugin(requireProjectId(projectId)),
  ];
}

/** The tree of `query` after {@link compilerPasses}. */
function applyCompilerPasses(
  query: ClickhouseCompilable,
  projectId: string,
  options: ClickhouseCompileOptions = {},
): RootOperationNode {
  // Behind an `any` boundary a delete/update/insert root still gets here.
  if (!SelectQueryNode.is(query.toOperationNode())) {
    throw new QueryCompileError(
      "Only select queries compile: the compiler passes scope the relations a select reads, not the rows a delete, update or insert writes.",
    );
  }
  return compilerPasses(projectId, options)
    .reduce((plugged, pass) => plugged.withPlugin(pass), query)
    .toOperationNode();
}

/** A WHERE condition's SQL text, its binds, and the events table it needs. */
export type CompiledCondition = CompiledClickhouseQuery & {
  /** Routing sent a logical `events` relation of the select to `events_full`. */
  requiresEventsFull: boolean;
};

/**
 * The WHERE of `query` as SQL, for raw-SQL builders that splice an AST
 * condition into their own query.
 *
 * Input: a select with a WHERE
 * (`selectFrom("events as e").where("e.name", "=", "x")`), the project, and a
 * placeholder prefix (`f_`).
 *
 * Output: `{ sql: "e.project_id = {f_1:String} and e.name =
 * {f_2:String}", params: { f_1: "proj", f_2: "x" },
 * requiresEventsFull: false }`.
 *
 * Behavior:
 * - runs {@link compilerPasses}, as {@link compileClickhouseQuery} does, so
 *   the WHERE carries what tenancy injects;
 * - binds take the types of the FROM relation;
 * - `requiresEventsFull` is the routing verdict: the caller reads
 *   `events_full` when it is set. Over `events_truncated` it is set by the
 *   same conditions; a caller that then reads `events_full` cuts its
 *   selected truncated columns itself.
 *
 * Errors (`QueryCompileError`):
 * - no WHERE;
 * - anything besides plain FROM tables and the WHERE, from the caller or a
 *   pass (a select list, WITH, JOIN, GROUP BY, ORDER BY, LIMIT, LIMIT BY,
 *   DISTINCT, FINAL, a subquery FROM): only the WHERE is emitted, so the
 *   rest would be dropped;
 * - a subquery or raw relation in the condition (`UnscopedRelationError`);
 * - a FROM of a `perRead` table without `withoutDedup`: FINAL is not
 *   emitted, and `dedup(…, "latest")` would turn the FROM into a subquery;
 * - a prefix that is not a plain identifier or ends in a digit;
 * - `sum()`/`avg()` over a non-numeric column (`TypeCompatibilityError`).
 *
 * Edge cases: placeholders are `paramPrefix` plus a counter; give each
 * condition of one query its own prefix. A prefix ending in a digit would let
 * two prefixes name one placeholder (`f1` + 1 and `f` + 11 are both `f11`).
 */
export function compileClickhouseCondition(
  query: ClickhouseCompilable,
  projectId: string,
  paramPrefix: string,
): CompiledCondition {
  assertParamPrefix(paramPrefix);
  requireProjectId(projectId);
  const unplugged = query.toOperationNode();
  assertSelectWithWhere(unplugged);
  assertNoLatest(unplugged);
  const node = applyCompilerPasses(query, projectId);
  assertSelectWithWhere(node);
  assertOnlyFromAndWhere(node);
  assertRelationFree(unplugged.where);
  return {
    ...new ClickHouseQueryCompiler(paramPrefix).compileCondition(node),
    requiresEventsFull: selectRelations(node).some(
      ({ table }) => table?.table.identifier.name === "events_full",
    ),
  };
}

/**
 * The params of several compiles (and legacy builders) spliced into one
 * query, as one map: `({ p1: "proj" }, { sti_1: "proj", projectId: "proj" })`
 * → `{ p1: "proj", sti_1: "proj", projectId: "proj" }`.
 * - A name bound to deep-equal values in several maps keeps that value.
 * - A name bound to two different values throws `QueryCompileError` naming
 *   it: one of the spliced queries would otherwise read the other's value.
 */
export function mergeClickhouseParams(
  ...maps: ReadonlyArray<Record<string, unknown>>
): Record<string, unknown> {
  const merged = new Map<string, unknown>();
  for (const map of maps) {
    for (const [name, value] of Object.entries(map)) {
      if (merged.has(name) && !isDeepStrictEqual(merged.get(name), value)) {
        throw new QueryCompileError(
          `Parameter "${name}" is bound to two different values by the queries spliced together; give each compile its own paramPrefix.`,
        );
      }
      merged.set(name, value);
    }
  }
  return Object.fromEntries(merged);
}

/** Throws on a placeholder prefix that is not {@link PARAM_NAME}. */
function assertParamPrefix(paramPrefix: string): void {
  if (!PARAM_NAME.test(paramPrefix)) {
    throw new QueryCompileError(
      `Parameter prefix "${paramPrefix}" must be a plain identifier that does not end in a digit.`,
    );
  }
}

/** Throws unless `node` is a select with a WHERE. */
function assertSelectWithWhere(
  node: RootOperationNode,
): asserts node is SelectQueryNode & { where: WhereNode } {
  if (!SelectQueryNode.is(node) || !node.where) {
    throw new QueryCompileError(
      "compileClickhouseCondition compiles the WHERE of a select.",
    );
  }
}

/**
 * Select fields a spliced condition may carry: the FROM and WHERE it is
 * compiled from. A select list is rejected: a WHERE reference to one of its
 * aliases would read a column of the caller's query instead.
 */
const CONDITION_SELECT_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "from",
  "where",
  // Emits nothing: the `withoutDedup` statement of a WHERE over a perRead table.
  "dedup",
]);

/**
 * Throws on a `dedup(…, "latest")` entry: its lowering puts the FROM table
 * in a subquery, which the WHERE-only splice cannot carry.
 */
function assertNoLatest(node: ClickHouseSelectQueryNode): void {
  const latest = node.dedup?.entries.find(({ mode }) => mode === "latest");
  if (latest) {
    throw new QueryCompileError(
      `compileClickhouseCondition cannot compile dedup(["${latest.table}"], "latest"): it reads the table through a subquery, which a spliced WHERE drops. Compile the query with compileClickhouseQuery, or state withoutDedup.`,
    );
  }
}

/**
 * Throws when the select carries anything the WHERE-only splice would drop:
 * - a field outside {@link CONDITION_SELECT_FIELDS}: WITH, JOIN, GROUP BY,
 *   HAVING, ORDER BY, LIMIT, OFFSET, LIMIT BY, DISTINCT, ARRAY JOIN, or a
 *   field added later;
 * - a FROM item that is not a plain table: a subquery, or FINAL from
 *   `dedup(…, "final")`.
 */
function assertOnlyFromAndWhere(node: ClickHouseSelectQueryNode): void {
  const extra = Object.entries(node)
    .filter(
      ([field, value]) =>
        value !== undefined && !CONDITION_SELECT_FIELDS.has(field),
    )
    .map(([field]) => field);
  if (extra.length > 0) {
    throw new QueryCompileError(
      `compileClickhouseCondition emits only the WHERE of a select over plain FROM tables; this select also has ${extra.join(", ")}.`,
    );
  }
  const nonTable = selectRelations(node).some(
    (relation) =>
      relation.table === undefined || FinalTableNode.is(relation.node),
  );
  if (nonTable) {
    throw new QueryCompileError(
      "compileClickhouseCondition emits only the WHERE of a select over plain FROM tables; a FROM item here is a subquery or FINAL.",
    );
  }
}

/**
 * SQL text of a typed expression, for raw-SQL builders that share an AST
 * definition: `metadataMap(e.metadata_names,
 * e.metadata_values)` → `mapFromArrays(arrayReverse(e.metadata_names),
 * arrayReverse(e.metadata_values))`. Throws on a subquery or raw relation
 * (nothing scopes it to a project) and on a bound value.
 */
export function renderClickhouseExpression(
  expression: Expression<unknown>,
): string {
  return renderNode(expression.toOperationNode());
}

/**
 * SQL text of each select of `query`, keyed by output name in select order,
 * for raw-SQL builders that share AST selects: `.select(["e.span_id as id",
 * eb.fn.min("e.start_time").as("start")])` → `{ id: "e.span_id as id",
 * start: "min(e.start_time) as start" }`. Only the select list is read; the
 * FROM just types its columns. Throws like {@link renderClickhouseExpression},
 * on a select without an output name (`*`, raw SQL), and on two selects
 * sharing one.
 */
export function renderClickhouseSelections<O>(
  query: SelectQueryBuilder<any, any, O>,
): Record<keyof O & string, string> {
  const rendered = (query.toOperationNode().selections ?? []).map(
    (selection) => [selectionName(selection), renderNode(selection)] as const,
  );
  assertDistinctOutputNames(rendered.map(([name]) => name));
  return Object.fromEntries(rendered) as Record<keyof O & string, string>;
}

/**
 * SQL text of a relation-free fragment. Runs none of {@link compilerPasses}:
 * the fragment has no FROM of its own for them to scope, route or dedup (the
 * raw-SQL query it is spliced into owns that), and one with a subquery or raw
 * relation throws here.
 */
function renderNode(node: OperationNode): string {
  assertRelationFree(node);
  assertAllowedCalls(node);
  return new ClickHouseQueryCompiler().compileExpression(node);
}

function assertDistinctOutputNames(names: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      throw new QueryCompileError(
        `Two rendered selects share the output name "${name}".`,
      );
    }
    seen.add(name);
  }
}

/** `expr as name` → `name`; an unaliased `e.col` → `col`. */
function selectionName({ selection }: SelectionNode): string {
  if (AliasNode.is(selection) && IdentifierNode.is(selection.alias)) {
    return selection.alias.name;
  }
  if (ReferenceNode.is(selection) && ColumnNode.is(selection.column)) {
    return selection.column.column.name;
  }
  throw new QueryCompileError(
    "A rendered select needs an output name: alias it, or select a column.",
  );
}
