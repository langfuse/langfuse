import {
  AndNode,
  BinaryOperationNode,
  ColumnNode,
  JoinNode,
  OnNode,
  OperatorNode,
  OrNode,
  ParensNode,
  RawNode,
  ReferenceNode,
  SelectQueryNode,
  TableNode,
  ValueNode,
  WhereNode,
  type JoinType,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError, UnscopedRelationError } from "./errors";
import {
  bracketForAnd,
  needsBracketsUnderAnd,
  walkNodes,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import {
  describeRelation,
  filteringClause,
  type FilteringClause,
} from "./relations";
import { rowScopePredicate, type RowScope } from "./rowScope";
import { DEDUP_SPECS, REGISTRY_TABLES } from "./schema";
import { SelectRewriteTransformer } from "./transformer";

const PROJECT_ID_COLUMN = "project_id";

/**
 * The join types the pass accepts. Every other type throws: a cross join has
 * no ON clause to scope (ClickHouse has no `CROSS JOIN … ON`), and lateral,
 * apply and USING joins are not ClickHouse SQL.
 */
const ALLOWED_JOINS: ReadonlySet<JoinType> = new Set([
  "InnerJoin",
  "LeftJoin",
  "RightJoin",
  "FullJoin",
]);

/**
 * Identity-based stamp. A copied `langfuseTenancy` property on a cloned node
 * is not enough — only trees that actually went through
 * {@link TenancyInjectionPlugin} are in this set.
 */
const TENANCY_STAMPED = new WeakSet<object>();

type ScopedRelation =
  | { kind: "table"; tableName: string; alias?: string }
  | { kind: "subquery" }
  | { kind: "raw" }
  | { kind: "other" };

/**
 * Mandatory tenancy injection. Attaches `project_id = {projectId}` to every
 * tenanted physical relation that does not already have that predicate, then
 * stamps the tree so {@link ClickHouseQueryCompiler} will compile it.
 *
 * FROM/JOIN sources must be table references or subqueries; anything else,
 * such as a table function, is rejected. The compiler rejects raw SQL other
 * than a column reference or an ORDER BY direction (`visitRaw`), so no raw
 * text reaches the emitted SQL.
 */
export class TenancyInjectionPlugin implements KyselyPlugin {
  constructor(
    private readonly projectId: string,
    private readonly rowScope?: RowScope,
  ) {
    requireProjectId(projectId);
  }

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    const transformer = new TenancyInjectionTransformer(
      this.projectId,
      this.rowScope,
    );
    const injected = transformer.transformNode(args.node) as RootOperationNode;
    return stampTenancy(injected);
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/**
 * Visits every select in the tree, subqueries and CTE bodies included, and
 * scopes that select's own FROM and JOIN relations.
 */
class TenancyInjectionTransformer extends SelectRewriteTransformer {
  constructor(
    private readonly projectId: string,
    private readonly rowScope?: RowScope,
  ) {
    super();
  }

  protected rewriteSelect(
    node: ClickHouseSelectQueryNode,
  ): ClickHouseSelectQueryNode {
    return injectSelect(node, this.projectId, this.rowScope);
  }
}

/**
 * Scopes each tenanted table in the clause {@link filteringClause} picks:
 * WHERE, its own join's ON, or a later join's ON. Throws for more than one
 * FROM item, for a join type or relation source the pass does not accept, and
 * for a tenanted table no clause can scope (a full join's item).
 *
 * Kysely keeps the FROM relations in `node.from.froms` and each join in
 * `node.joins`: a `JoinNode` holds the join type, the joined relation (`table`)
 * and its `on` condition. Below, `join` is that `JoinNode` and `relation` its
 * joined relation, classified.
 */
function injectSelect(
  node: ClickHouseSelectQueryNode,
  projectId: string,
  rowScope?: RowScope,
): ClickHouseSelectQueryNode {
  const fromRelations = (node.from?.froms ?? []).map(classifyRelation);
  const joinRelations = (node.joins ?? []).map((join) => ({
    join,
    relation: classifyRelation(join.table),
  }));

  assertSingleFrom(fromRelations);
  for (const relation of fromRelations) {
    assertRelationAllowed(relation);
  }
  for (const { join, relation } of joinRelations) {
    assertJoinTypeAllowed(join);
    assertRelationAllowed(relation);
  }
  const scopes = placeScopes(fromRelations, joinRelations);
  const tablesScopedIn = (
    isClause: (placement: TenancyScope["placement"]) => boolean,
  ) =>
    scopes
      .filter(({ placement }) => isClause(placement))
      .map(({ table }) => table);

  const where = scopeInWhere(
    node.where,
    tablesScopedIn(({ clause }) => clause === "where"),
    projectId,
    rowScope,
  );
  const joins = joinRelations.map(({ join }, index) =>
    scopeInOn(
      join,
      tablesScopedIn(
        (placement) => placement.clause === "on" && placement.join === index,
      ),
      where,
      projectId,
      rowScope,
    ),
  );

  return {
    ...node,
    ...(where ? { where } : {}),
    ...(joins.length > 0 ? { joins } : {}),
  };
}

/**
 * Every registry table is tenanted. A global relation needs an exception
 * here, not a flag in `schema.ts`, so opting a table out of the project scope
 * is reviewed with this pass. Names outside the registry are CTEs.
 */
function isTenantedTable(
  r: ScopedRelation,
): r is Extract<ScopedRelation, { kind: "table" }> {
  return r.kind === "table" && REGISTRY_TABLES.has(r.tableName);
}

/**
 * A tenanted table and the clause its scope goes in: WHERE, or the ON of the
 * join at that index of the select's joins.
 */
type TenancyScope = {
  table: Extract<ScopedRelation, { kind: "table" }>;
  placement: Exclude<FilteringClause, { clause: "none" }>;
};

/**
 * Pairs each tenanted table of the select with its {@link filteringClause}.
 * Throws {@link rejectUnscopable} for one that has none.
 */
function placeScopes(
  fromRelations: ScopedRelation[],
  joinRelations: { join: JoinNode; relation: ScopedRelation }[],
): TenancyScope[] {
  const joins = joinRelations.map(({ join }) => join);
  const items = [
    ...fromRelations.map((relation) => ({ relation, item: 0 })),
    ...joinRelations.map(({ relation }, index) => ({
      relation,
      item: index + 1,
    })),
  ];
  return items.flatMap(({ relation, item }) => {
    if (!isTenantedTable(relation)) return [];
    const placement = filteringClause(joins, item);
    if (placement.clause === "none") {
      return rejectUnscopable(
        relation,
        item === 0 ? undefined : joins[item - 1].joinType,
      );
    }
    return [{ table: relation, placement }];
  });
}

/**
 * Prepends `<alias>.project_id = {projectId}` to WHERE for each table WHERE
 * does not scope yet.
 */
function scopeInWhere(
  where: WhereNode | undefined,
  tables: Extract<ScopedRelation, { kind: "table" }>[],
  projectId: string,
  rowScope?: RowScope,
): WhereNode | undefined {
  let scoped = where;
  for (const table of tables) {
    // PROTOTYPE: the row scope is ANDed whether or not the caller already scoped project_id.
    const policy = rowScope && policyPredicate(rowScope, table);
    if (policy) {
      scoped = scoped
        ? WhereNode.create(AndNode.create(policy, bracketForAnd(scoped.where)))
        : WhereNode.create(policy);
    }
    if (!predicateCovers(scoped?.where, table, projectId)) {
      const predicate = projectIdPredicate(table, projectId);
      // Prepend: the tenancy scope is the leading WHERE predicate, so its bound
      // value keeps a stable (first) parameter position regardless of the other
      // predicates a caller wrote.
      scoped = scoped
        ? WhereNode.create(
            AndNode.create(predicate, bracketForAnd(scoped.where)),
          )
        : WhereNode.create(predicate);
    }
  }
  return scoped;
}

/**
 * ANDs `<alias>.project_id = {projectId}` into the join's ON for each of
 * `tables` that neither WHERE nor that ON scopes yet; returns the join
 * unchanged when none is left.
 *
 * @param tables the tenanted tables whose scope goes in this join's ON: its
 *   own table for an inner or left join, and earlier items it filters
 */
function scopeInOn(
  join: JoinNode,
  tables: Extract<ScopedRelation, { kind: "table" }>[],
  where: WhereNode | undefined,
  projectId: string,
  rowScope?: RowScope,
): JoinNode {
  const predicates = [
    ...tables
      .filter(
        (table) =>
          !predicateCovers(where?.where, table, projectId) &&
          !predicateCovers(join.on?.on, table, projectId),
      )
      .map((table) => projectIdPredicate(table, projectId)),
    ...tables.flatMap((table) => {
      const policy = rowScope && policyPredicate(rowScope, table);
      return policy ? [policy] : [];
    }),
  ];
  if (predicates.length === 0) return join;
  // `on <caller on> and <alias>.project_id = {projectId} [and …]`
  const scope = predicates.reduce((left, right) => AndNode.create(left, right));
  if (!join.on) {
    return JoinNode.createWithOn(join.joinType, join.table, scope);
  }
  return {
    ...join,
    on: OnNode.create(AndNode.create(bracketForAnd(join.on.on), scope)),
  };
}

/** Builder method of each join type {@link rejectUnscopable} names. */
const JOIN_METHODS: Partial<Record<JoinType, string>> = {
  RightJoin: "rightJoin",
  FullJoin: "fullJoin",
};

/**
 * Throws for a tenanted table no clause can scope while keeping the rows a
 * join null-extends it in: a full join's table, or a FROM table or right
 * join's table that a full join null-extends before an inner or right join's
 * ON filters it. A full join's ON filters neither side, and a WHERE scope
 * drops the null-extended rows (`project_id = ''`). A subquery filters its
 * own `project_id` and keeps them. The message's example puts the subquery
 * where the table stood (`joinType` unset: the FROM item) and states a dedup
 * choice only for a `perRead` table.
 */
function rejectUnscopable(
  relation: Extract<ScopedRelation, { kind: "table" }>,
  joinType?: JoinType,
): never {
  const name = relation.alias ?? relation.tableName;
  const perRead = DEDUP_SPECS[relation.tableName]?.strategy === "perRead";
  const subquery = `db.selectFrom("<table> as ${name}")${perRead ? `.$call(dedup(["<table>"], "final"))` : ""}.select(["${name}.<column>", …]).as("${name}")`;
  const example =
    joinType === undefined
      ? `selectFrom(${subquery})`
      : `.${JOIN_METHODS[joinType] ?? "join"}(${subquery}, <on>)`;
  throw new UnscopedRelationError(
    `Tenanted table "${name}" is rejected where a full join null-extends it before an inner or right join can filter it: a full join's ON filters neither side, and a WHERE scope drops the null-extended rows. Read it through a subquery that takes its place as the ${joinType === undefined ? "FROM item" : "joined table"}${perRead ? " and states its dedup choice" : ""}, e.g. ${example}. List the columns you read: selectAll misses MATERIALIZED and ALIAS columns and cannot expand the logical "events" relation. The tenancy pass scopes the subquery's own WHERE.`,
  );
}

/** Throws for every join type outside {@link ALLOWED_JOINS}. */
function assertJoinTypeAllowed(join: JoinNode): void {
  if (!ALLOWED_JOINS.has(join.joinType)) {
    throw new UnscopedRelationError(
      `${join.joinType} is rejected: only inner, left, right and full joins are accepted. A cross join has no ON clause the tenancy pass can scope, and lateral, apply and USING joins are not ClickHouse SQL. Use an inner join with an explicit ON condition instead.`,
    );
  }
}

/** Throws for a comma FROM list, which ClickHouse reads as a cross join. */
function assertSingleFrom(fromRelations: ScopedRelation[]): void {
  if (fromRelations.length > 1) {
    throw new UnscopedRelationError(
      `A select with ${fromRelations.length} FROM items is rejected: ClickHouse reads \`from a, b\` as a cross join. Use an inner join with an explicit ON condition instead.`,
    );
  }
}

function assertRelationAllowed(relation: ScopedRelation): void {
  if (relation.kind === "raw") {
    throw new UnscopedRelationError(
      "Raw SQL table sources are rejected: they can introduce an unscoped relation that the tenancy pass cannot prove. Use a traced table reference instead.",
    );
  }
  if (relation.kind === "other") {
    throw new UnscopedRelationError(
      "Only table references and subqueries are accepted as FROM/JOIN sources: a table function such as remote() or merge() reads a relation the tenancy pass cannot scope.",
    );
  }
}

function classifyRelation(node: OperationNode): ScopedRelation {
  const { source, table, alias } = describeRelation(node);
  if (table) {
    return { kind: "table", tableName: tableNameOf(table), alias };
  }
  if (RawNode.is(source)) return { kind: "raw" };
  if (SelectQueryNode.is(source)) return { kind: "subquery" };
  return { kind: "other" };
}

function tableNameOf(node: TableNode): string {
  return node.table.identifier.name;
}

/**
 * `<alias>.project_id`, or `<table>.project_id` for an unaliased table. Never
 * bare: a bare column can bind to another relation in scope.
 */
function projectIdColumn(
  table: Extract<ScopedRelation, { kind: "table" }>,
): OperationNode {
  return ReferenceNode.create(
    ColumnNode.create(PROJECT_ID_COLUMN),
    TableNode.create(table.alias ?? table.tableName),
  );
}

/** policyPredicate is the row scope's predicate on one tenanted relation. */
function policyPredicate(
  rowScope: RowScope,
  table: Extract<ScopedRelation, { kind: "table" }>,
): OperationNode | undefined {
  return rowScopePredicate(
    rowScope,
    table.tableName,
    table.alias ?? table.tableName,
  );
}

/** `<alias>.project_id = {projectId}`, the id bound. */
function projectIdPredicate(
  table: Extract<ScopedRelation, { kind: "table" }>,
  projectId: string,
): OperationNode {
  return BinaryOperationNode.create(
    projectIdColumn(table),
    OperatorNode.create("="),
    ValueNode.create(projectId),
  );
}

/**
 * True only when `expr` provably constrains `table` to `projectId`. Both halves
 * matter: the left operand must be `table`'s qualified `project_id` column *and*
 * the right operand must be the literal `projectId` the query is compiled for.
 * A predicate such as `project_id = <someOtherProject>` or
 * `o.project_id = t.project_id` does not scope the relation to the request's
 * project, so it is not covered and the pass injects the correct predicate.
 */
function predicateCovers(
  expr: OperationNode | undefined,
  table: Extract<ScopedRelation, { kind: "table" }>,
  projectId: string,
): boolean {
  if (!expr) return false;
  if (AndNode.is(expr)) {
    // `pid and a or b` compiles flat and reads `(pid and a) or b`: a conjunct
    // only covers when every sibling binds under the AND.
    if (needsBracketsUnderAnd(expr)) return false;
    return (
      predicateCovers(expr.left, table, projectId) ||
      predicateCovers(expr.right, table, projectId)
    );
  }
  if (OrNode.is(expr)) {
    return (
      predicateCovers(expr.left, table, projectId) &&
      predicateCovers(expr.right, table, projectId)
    );
  }
  if (ParensNode.is(expr)) {
    return predicateCovers(expr.node, table, projectId);
  }
  if (!BinaryOperationNode.is(expr) || !OperatorNode.is(expr.operator)) {
    return false;
  }
  if (!isProjectIdColumn(expr.leftOperand, table)) {
    return false;
  }
  return (
    expr.operator.operator === "=" &&
    isProjectIdValue(expr.rightOperand, projectId)
  );
}

function isProjectIdColumn(
  node: OperationNode,
  table: Extract<ScopedRelation, { kind: "table" }>,
): boolean {
  // A bare `project_id` never counts: ClickHouse may bind it to a SELECT or
  // ARRAY JOIN alias, or to another relation in scope, instead of `table`.
  if (ReferenceNode.is(node) && ColumnNode.is(node.column) && node.table) {
    if (node.column.column.name !== PROJECT_ID_COLUMN) return false;
    const referenced = tableNameOf(node.table);
    // Once a relation is aliased, its physical table name is no longer a valid
    // SQL qualifier for it — only the alias is. Accepting the physical name
    // here would let one relation's predicate "cover" a *different* relation
    // whose physical name collides with this alias (e.g. `scores AS traces`
    // joined to `traces AS t`), leaving the second relation unscoped. Mirror
    // projectIdPredicate: alias when present, else the table name.
    return table.alias
      ? referenced === table.alias
      : referenced === table.tableName;
  }
  return false;
}

function isProjectIdValue(node: OperationNode, projectId: string): boolean {
  return ValueNode.is(node) && node.value === projectId;
}

export function requireProjectId(projectId: string | undefined): string {
  if (typeof projectId !== "string" || !projectId) {
    throw new QueryCompileError(
      "projectId is required: a query with no tenancy scope cannot compile.",
    );
  }
  return projectId;
}

function stampTenancy<T extends object>(node: T): T {
  TENANCY_STAMPED.add(node);
  return node;
}

/**
 * Carries the stamp from a rewrite pass's input root `from` to the root `to`
 * it returns, which is a new object. Identity-based: a copied property is not
 * a valid stamp. If `from` is unstamped, `to` stays unstamped and the
 * compiler refuses it. Only `passHarness.ts` calls it, to render one pass's
 * output.
 *
 * @internal
 */
export function stampCompiledTree<T extends object>(from: object, to: T): T {
  return TENANCY_STAMPED.has(from) ? stampTenancy(to) : to;
}

export function assertTenancyStamped(node: RootOperationNode): void {
  if (!TENANCY_STAMPED.has(node)) {
    throw new QueryCompileError(
      "Refusing to compile: the tenancy injection pass was not applied. Compile through compileClickhouseQuery() with a projectId.",
    );
  }
}

/**
 * Rejects a standalone expression that reads a relation: a subquery. Outside
 * a query there is no tenancy scope to inject into it.
 */
export function assertRelationFree(node: OperationNode): void {
  rejectSubqueries(node);
}

function rejectSubqueries(root: unknown): void {
  walkNodes(root, (node) => {
    if (SelectQueryNode.is(node)) {
      throw new UnscopedRelationError(
        "A standalone expression cannot contain a subquery: it has no tenancy scope. Compile the query through compileClickhouseQuery() instead.",
      );
    }
  });
}
