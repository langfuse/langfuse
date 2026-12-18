/**
 * Rejects grouping by a large value: a metadata value or payload column
 * ({@link LARGE_VALUE_COLUMN_SETS}), or an expression that carries one. Such
 * a key makes an unbounded number of groups, each with a key of unbounded
 * length, so aggregation memory and the result grow with the data.
 *
 * Key slots, per select: GROUP BY items (every key of GROUPING SETS, ROLLUP
 * and CUBE), LIMIT BY keys, DISTINCT ON keys, every select-list item of a
 * SELECT DISTINCT, and the PARTITION BY of a window. Other clauses group
 * nothing. A GROUP BY, LIMIT BY or DISTINCT ON key that names no column or
 * alias throws: ClickHouse may read a constant there as a select-list
 * position.
 *
 *     group by e.metadata_values[indexOf(e.metadata_names, 'k')]   -- rejected
 *     group by owner  -- rejected when `owner` aliases the lookup above, or
 *                     -- names a FROM-subquery or CTE column that selects it
 *     group by arrayJoin(e.metadata_names)                          -- allowed: keys
 *     group by toBool(s.metadata['evaluator_test'] = 'true')        -- allowed: a boolean
 *     group by e.metadata_values[indexOf(e.metadata_names,
 *       'langfuse.gateway.api_key.owner.user_id')]  -- allowed: a short key
 *
 * A key resolves as ClickHouse resolves it, first match wins:
 * 1. a parameter of a lambda the key is in, within the key's own select;
 * 2. a select-list or ARRAY JOIN alias of its select;
 * 3. a column of the select's relations, checked in each relation that has
 *    it;
 * 4. steps 2 and 3 in each enclosing select, innermost first.
 *
 * A relation column resolves further:
 * - of a FROM subquery, a CTE or a UNION: the select-list item at its
 *   position, in every branch;
 * - through a `*` or `t.*`: the column of the one relation it expands to.
 *
 * A name that resolves to nothing, a `*` column two relations have, a column
 * of a CTE with a column list (`with c(a, b) as …`), or a column of a UNION
 * with a star in any branch throws `QueryCompileError`. The compiler rejects
 * the identifier `all`, which ClickHouse reads as GROUP BY ALL.
 *
 * Whether a resolved key carries a large value fails closed: every node
 * carries what its children carry, except comparisons, AND/OR/NOT and the
 * functions and aggregates in {@link NON_CARRYING_CALLS}, whose results are
 * booleans, numbers, positions or hashes, `mapKeys` of a table's map
 * column, and the value of a {@link SHORT_METADATA_KEYS} key
 * ({@link isShortMetadataLookup}).
 *
 * Runs before routing, so it reads the logical `events` and
 * `events_truncated` relations the call site wrote. Aggregates that collect
 * values (`groupUniqArray(e.input)`) are not keys and are not checked here.
 */
import {
  AndNode,
  BinaryOperationNode,
  ColumnNode,
  FunctionNode,
  AggregateFunctionNode,
  OperatorNode,
  OrNode,
  OverNode,
  PrimitiveValueListNode,
  ReferenceNode,
  SelectAllNode,
  SelectQueryNode,
  TupleNode,
  UnaryOperationNode,
  ValueListNode,
  ValueNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { cteName } from "./ctes";
import { QueryCompileError } from "./errors";
import {
  ArrayIndexNode,
  GroupingSetsNode,
  ParametricAggregateNode,
  isRawReference,
  walkNodes,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import { isPlainAlias, selectRelations, type Relation } from "./relations";
import {
  LARGE_VALUE_COLUMN_SETS,
  SHORT_METADATA_KEYS,
  TABLE_BIND_TYPES,
} from "./schema";

/**
 * Comparison and logical operators: their result is a boolean, whatever the
 * operands. `->` is not here: a lambda carries its body.
 */
const NON_CARRYING_OPERATORS: ReadonlySet<string> = new Set([
  "=",
  "==",
  "!=",
  "<>",
  "<",
  ">",
  "<=",
  ">=",
  "in",
  "not in",
  "like",
  "not like",
  "ilike",
  "not ilike",
  "is",
  "is not",
  "between",
  "not between",
  "between symmetric",
  "not between symmetric",
  "and",
  "or",
  "not",
  "exists",
  "not exists",
]);

/**
 * Functions and aggregates whose result cannot hold their argument's value:
 * a boolean, a count, a length, a position, or a hash.
 * - Every other call carries its arguments: a new pass-through helper
 *   (`lowerUTF8`, `substring`) is rejected until it is listed here.
 * - `mapKeys` is not listed: a map column's keys are short
 *   ({@link carriedRead}), a map built from values has those values as keys.
 */
const NON_CARRYING_CALLS: ReadonlySet<string> = new Set([
  "length",
  "lengthUTF8",
  "empty",
  "notEmpty",
  "has",
  "hasAny",
  "hasAll",
  "mapContains",
  "indexOf",
  "countEqual",
  "position",
  "positionUTF8",
  "positionCaseInsensitive",
  "positionCaseInsensitiveUTF8",
  "startsWith",
  "endsWith",
  "isNull",
  "isNotNull",
  "toBool",
  "cityHash64",
  "xxHash32",
  "xxHash64",
  "count",
  "countIf",
  "uniq",
  "uniqIf",
  "uniqExact",
  "uniqExactIf",
  "sum",
  "sumIf",
  "avg",
  "avgIf",
]);

export class LargeGroupingPlugin implements KyselyPlugin {
  /** @param allowLargeGroupings The compile's opt-in: the pass checks nothing. */
  constructor(private readonly allowLargeGroupings: boolean) {}

  /** `args.node` unchanged; throws `QueryCompileError` for a key that carries a large value. */
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    if (!this.allowLargeGroupings) checkSelects(args.node, undefined);
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/** A declared large column a key reads: `e.metadata_values` of `events`. */
type LargeRead = { relation: string; table: string; column: string };

/**
 * One select, while its keys resolve: its CTEs by name, and the select it is
 * nested in (a subquery's, CTE body's or UNION branch's parent), whose names
 * an unresolved one falls back to.
 */
type Scope = {
  select: ClickHouseSelectQueryNode;
  ctes: ReadonlyMap<string, CteBody>;
  parent: Scope | undefined;
};

/** A CTE's body, and whether it declares a column list (`with x(a, b) as …`). */
type CteBody = { body: OperationNode; hasColumnList: boolean };

/**
 * What one key's resolution has in hand:
 * - `scope`: the select whose names it resolves;
 * - `lambdaParams`: parameters of the lambdas the walk is inside;
 * - `resolving`: aliases, ARRAY JOIN items and relation outputs on the
 *   resolution stack. Inside its own expression a name skips its alias
 *   (`aliasRef("x").as("x")` reads the relation's `x`), and a cycle throws.
 */
type Resolution = {
  scope: Scope;
  lambdaParams: ReadonlySet<string>;
  resolving: Set<object>;
};

/** Checks every select under `value`, each in the scope of the select it is nested in. */
function checkSelects(value: unknown, parent: Scope | undefined): void {
  walkNodes(value, (node) => {
    if (!SelectQueryNode.is(node)) return;
    checkSelect(node, parent);
    return false;
  });
}

/** Checks the keys of `select`, then every select nested in it. */
function checkSelect(select: SelectQueryNode, parent: Scope | undefined): void {
  const scope: Scope = { select, ctes: cteBodies(select), parent };
  for (const { slot, key, positional } of groupingKeys(select)) {
    if (positional) assertNamesColumn(slot, key);
    assertNoLargeKey(slot, key, scope);
  }
  for (const child of Object.values(select)) checkSelects(child, scope);
}

/** Throws `QueryCompileError` when `key`, resolved in `scope`, carries a large value. */
function assertNoLargeKey(
  slot: string,
  key: OperationNode,
  scope: Scope,
): void {
  const read = carriedRead(key, {
    scope,
    lambdaParams: new Set(),
    resolving: new Set(),
  });
  if (read) {
    throw new QueryCompileError(
      `${slot} key reads ${read.relation}.${read.column}, a large value of "${read.table}": its groups are unbounded in number and key length. Group by a bounded expression of it (a comparison, length(), has()), or compile with { allowLargeGroupings: true } only for a project shouldAllowLargeGroupings(projectId) allows (LANGFUSE_METADATA_BREAKDOWN_PROJECT_IDS), or at a call site that bounds the number of groups or the key length and says why.`,
    );
  }
}

function cteBodies(select: SelectQueryNode): ReadonlyMap<string, CteBody> {
  return new Map(
    (select.with?.expressions ?? []).map((cte) => [
      cteName(cte),
      {
        body: cte.expression,
        hasColumnList: cte.name.columns !== undefined,
      },
    ]),
  );
}

/**
 * A key of `select`, with the clause it stands in. `positional`: ClickHouse
 * reads a constant in this slot as a select-list position
 * (`enable_positional_arguments`, on by default).
 */
type GroupingKey = { slot: string; key: OperationNode; positional: boolean };

/** The key slots of `select`. */
function groupingKeys(select: ClickHouseSelectQueryNode): GroupingKey[] {
  const keys: GroupingKey[] = [];
  const add = (
    slot: string,
    nodes: readonly OperationNode[],
    positional: boolean,
  ) => {
    for (const key of nodes) keys.push({ slot, key, positional });
  };
  for (const { groupBy } of select.groupBy?.items ?? []) {
    const item: { kind: string } = groupBy;
    add(
      "GROUP BY",
      GroupingSetsNode.is(item) ? item.sets.flat() : [groupBy],
      true,
    );
  }
  add("LIMIT BY", select.limitBy?.columns ?? [], true);
  add("DISTINCT ON", select.distinctOn ?? [], true);
  if (select.frontModifiers?.some(({ modifier }) => modifier === "Distinct")) {
    add(
      "DISTINCT",
      (select.selections ?? []).map(({ selection }) => selection),
      false,
    );
  }
  add("PARTITION BY", windowPartitionKeys(select), false);
  return keys;
}

/**
 * Throws `QueryCompileError` when a key in a positional slot names no column
 * or alias: ClickHouse may read it as a position (`2`, `(2)`, `- 1`, a bound
 * value), and the pass does not resolve positions.
 */
function assertNamesColumn(slot: string, key: OperationNode): void {
  let named = false;
  walkNodes(key, (node) => {
    if (ReferenceNode.is(node)) named = true;
    return !named;
  });
  if (!named) {
    throw new QueryCompileError(
      `The large-grouping check cannot read a ${slot} key that names no column or alias: ClickHouse may read a constant there as a select-list position. Name the column or alias.`,
    );
  }
}

/** PARTITION BY keys of the windows in `select`'s own clauses, not its subqueries'. */
function windowPartitionKeys(select: SelectQueryNode): OperationNode[] {
  const keys: OperationNode[] = [];
  walkNodes(select, (node) => {
    if (node !== select && SelectQueryNode.is(node)) return false;
    if (OverNode.is(node)) {
      for (const item of node.partitionBy?.items ?? []) {
        keys.push(item.partitionBy);
      }
    }
  });
  return keys;
}

/**
 * The first declared large column `node` carries, or `undefined`. Each case
 * recurses into a strictly smaller node, or resolves a name to an expression
 * of another select or alias, which `resolving` keeps from repeating.
 */
function carriedRead(
  node: OperationNode,
  resolution: Resolution,
): LargeRead | undefined {
  if (
    ValueNode.is(node) ||
    PrimitiveValueListNode.is(node) ||
    AndNode.is(node) ||
    OrNode.is(node)
  ) {
    return undefined;
  }
  if (ValueListNode.is(node)) return firstCarried(node.values, resolution);
  if (isRawReference(node)) return carriedRead(node.parameters[0], resolution);
  if (SelectAllNode.is(node)) throw unresolved("*");
  if (ReferenceNode.is(node)) {
    if (!ColumnNode.is(node.column)) throw unresolved("*");
    const column = node.column.column.name;
    if (column === "*") throw unresolved("*");
    const qualifier = node.table?.table.identifier.name;
    if (qualifier === undefined) return resolveUnqualified(column, resolution);
    // A tuple element of a lambda parameter (`skill.skillName`): like the
    // parameter, it carries nothing; its array argument is checked where it
    // is passed.
    if (resolution.lambdaParams.has(qualifier)) return undefined;
    return resolveQualified(qualifier, column, resolution);
  }
  if (ColumnNode.is(node)) {
    return resolveUnqualified(node.column.name, resolution);
  }
  if (BinaryOperationNode.is(node)) {
    const operator = operatorText(node.operator);
    if (operator === "->") return carriedByLambda(node, resolution);
    if (operator !== undefined && NON_CARRYING_OPERATORS.has(operator)) {
      return undefined;
    }
  }
  if (UnaryOperationNode.is(node)) {
    const operator = operatorText(node.operator);
    if (operator !== undefined && NON_CARRYING_OPERATORS.has(operator)) {
      return undefined;
    }
  }
  if (FunctionNode.is(node)) {
    if (NON_CARRYING_CALLS.has(node.func)) return undefined;
    if (
      node.func === "mapKeys" &&
      node.arguments.length === 1 &&
      isTableColumn(node.arguments[0], resolution)
    ) {
      return undefined;
    }
    return firstCarried(node.arguments, resolution);
  }
  if (AggregateFunctionNode.is(node)) {
    if (NON_CARRYING_CALLS.has(node.func)) return undefined;
    return firstCarried(node.aggregated, resolution);
  }
  const custom: { kind: string } = node;
  if (ArrayIndexNode.is(custom) && isShortMetadataLookup(custom, resolution)) {
    return undefined;
  }
  if (ParametricAggregateNode.is(custom)) {
    if (NON_CARRYING_CALLS.has(custom.func.name)) return undefined;
    return firstCarried(custom.args, resolution);
  }
  if (SelectQueryNode.is(node)) {
    // Its names resolve in its own FROM, which may shadow an outer alias:
    // `scores as s` outside, `(select s.input from events as s)` inside.
    throw new QueryCompileError(
      "The large-grouping check cannot read a scalar subquery in a GROUP BY, DISTINCT, LIMIT BY or PARTITION BY key: join it and name its column.",
    );
  }
  // Any other node (subscript, CASE, tuple, cast, alias, parens, …) carries
  // what its children carry.
  return firstCarried(childNodes(node), resolution);
}

function firstCarried(
  nodes: readonly OperationNode[],
  resolution: Resolution,
): LargeRead | undefined {
  for (const node of nodes) {
    const read = carriedRead(node, resolution);
    if (read) return read;
  }
  return undefined;
}

/** `x -> body` / `(x, y) -> body`: the body, with the parameters bound. */
function carriedByLambda(
  node: BinaryOperationNode,
  resolution: Resolution,
): LargeRead | undefined {
  const params = TupleNode.is(node.leftOperand)
    ? node.leftOperand.values
    : [node.leftOperand];
  const lambdaParams = new Set(resolution.lambdaParams);
  for (const param of params) lambdaParams.add(paramName(param));
  return carriedRead(node.rightOperand, { ...resolution, lambdaParams });
}

/** The name a lambda parameter binds: `x` for `ColumnNode x` or `sql.ref("x")`. */
function paramName(node: OperationNode): string {
  if (ColumnNode.is(node)) return node.column.name;
  const reference = isRawReference(node) ? node.parameters[0] : node;
  if (
    ReferenceNode.is(reference) &&
    !reference.table &&
    ColumnNode.is(reference.column)
  ) {
    return reference.column.column.name;
  }
  throw new QueryCompileError(
    "The large-grouping check cannot read a lambda parameter that is not a plain name.",
  );
}

/**
 * Whether `node` looks up a {@link SHORT_METADATA_KEYS} key by a constant
 * name on a table's metadata columns, as `metadataValue` and
 * `firstMetadataValue` build it:
 *
 *     mapFromArrays(arrayReverse(e.metadata_names), arrayReverse(e.metadata_values))['k']
 *     e.metadata_values[indexOf(e.metadata_names, 'k')]
 *
 * Their marker vouches that the arrays are one relation's `metadata_names`
 * and `metadata_values`. Every reference must also be a table column: a CTE
 * or subquery may output any value as `metadata_values`.
 */
function isShortMetadataLookup(
  node: ArrayIndexNode,
  resolution: Resolution,
): boolean {
  if (!node.metadataLookup) return false;
  const key = metadataLookupKey(node);
  if (
    key === undefined ||
    !ValueNode.is(key) ||
    typeof key.value !== "string" ||
    !SHORT_METADATA_KEYS.has(key.value)
  ) {
    return false;
  }
  let tableColumns = true;
  walkNodes([node.array, node.index], (child) => {
    if (ReferenceNode.is(child)) {
      if (!isTableColumn(child, resolution)) tableColumns = false;
      return false;
    }
    if (ColumnNode.is(child)) tableColumns = false;
  });
  return tableColumns;
}

/** The key of a metadata lookup: the map subscript, or the `indexOf` element. */
function metadataLookupKey(node: ArrayIndexNode): OperationNode | undefined {
  if (FunctionNode.is(node.array)) return node.index;
  if (FunctionNode.is(node.index) && node.index.func === "indexOf") {
    return node.index.arguments[1];
  }
  return undefined;
}

/**
 * Resolves `qualifier.column` to the FROM/JOIN item named `qualifier` (its
 * alias, else its table name) in the innermost select that has one.
 */
function resolveQualified(
  qualifier: string,
  column: string,
  resolution: Resolution,
): LargeRead | undefined {
  const found = qualifiedRelation(qualifier, resolution.scope);
  if (!found) throw unresolved(`${qualifier}.${column}`);
  return relationColumn(found.relation, column, {
    ...resolution,
    scope: found.scope,
  });
}

/** The FROM/JOIN item named `qualifier` in the innermost select of `scope` that has one, with that select's scope. */
function qualifiedRelation(
  qualifier: string,
  scope: Scope,
): { relation: Relation; scope: Scope } | undefined {
  for (let s: Scope | undefined = scope; s; s = s.parent) {
    const relation = selectRelations(s.select).find(
      (candidate) => relationName(candidate) === qualifier,
    );
    if (relation) return { relation, scope: s };
  }
  return undefined;
}

/**
 * Whether `node` is `q.column` of a registry table: `q` names a FROM/JOIN
 * table, not a CTE, subquery or lambda parameter. An unqualified name is
 * not, whatever it resolves to.
 */
function isTableColumn(node: OperationNode, resolution: Resolution): boolean {
  const reference = isRawReference(node) ? node.parameters[0] : node;
  const qualifier = ReferenceNode.is(reference)
    ? reference.table?.table.identifier.name
    : undefined;
  if (qualifier === undefined || resolution.lambdaParams.has(qualifier)) {
    return false;
  }
  const found = qualifiedRelation(qualifier, resolution.scope);
  return (
    found !== undefined &&
    found.relation.table !== undefined &&
    !relationOutput(found.relation, found.scope)
  );
}

/**
 * Resolves an unqualified `name`, per select from the innermost out: a lambda
 * parameter (carries nothing; its array argument is checked where it is
 * passed), a select-list or ARRAY JOIN alias not already being resolved, then
 * the relations that have a column `name`: it carries what any of them
 * carries.
 */
function resolveUnqualified(
  name: string,
  resolution: Resolution,
): LargeRead | undefined {
  if (resolution.lambdaParams.has(name)) return undefined;
  for (
    let scope: Scope | undefined = resolution.scope;
    scope;
    scope = scope.parent
  ) {
    // An enclosing select's alias is not inside the key's lambdas.
    const inScope =
      scope === resolution.scope
        ? resolution
        : { ...resolution, scope, lambdaParams: new Set<string>() };
    const alias = aliasedExpression(scope.select, name, resolution.resolving);
    if (alias) {
      resolution.resolving.add(alias.marker);
      try {
        return carriedRead(alias.expression, inScope);
      } finally {
        resolution.resolving.delete(alias.marker);
      }
    }
    const owners = selectRelations(scope.select).filter((relation) =>
      relationHasColumn(relation, name, scope),
    );
    for (const owner of owners) {
      const read = relationColumn(owner, name, inScope);
      if (read) return read;
    }
    if (owners.length > 0) return undefined;
  }
  throw unresolved(name);
}

/**
 * The select-list item or ARRAY JOIN item of `select` aliased `name`, unless
 * it is on the resolution stack. `marker` is the node that stands for it there.
 */
function aliasedExpression(
  select: ClickHouseSelectQueryNode,
  name: string,
  resolving: ReadonlySet<object>,
): { expression: OperationNode; marker: object } | undefined {
  for (const { selection } of select.selections ?? []) {
    if (
      isPlainAlias(selection) &&
      selection.alias.name === name &&
      !resolving.has(selection)
    ) {
      return { expression: selection.node, marker: selection };
    }
  }
  for (const arrayJoin of select.arrayJoins ?? []) {
    for (const item of arrayJoin.items) {
      if (item.alias.name === name && !resolving.has(item)) {
        return { expression: item.expression, marker: item };
      }
    }
  }
  return undefined;
}

/** `scores as s` → `s`, `traces` → `traces`. */
function relationName({ alias, table }: Relation): string | undefined {
  return alias ?? table?.table.identifier.name;
}

/** The CTE `name` declared in `scope` or an enclosing select. */
function cteInScope(name: string, scope: Scope): CteBody | undefined {
  for (let s: Scope | undefined = scope; s; s = s.parent) {
    const cte = s.ctes.get(name);
    if (cte) return cte;
  }
  return undefined;
}

/**
 * Whether `relation` of `scope.select` has a column `name`: a registry
 * table's column, or a CTE's or subquery's output that names it. A column
 * only a `*` there outputs is not found.
 */
function relationHasColumn(
  relation: Relation,
  name: string,
  scope: Scope,
): boolean {
  const output = relationOutput(relation, scope);
  if (!output) {
    const table = relation.table?.table.identifier.name;
    return table !== undefined && TABLE_BIND_TYPES[table]?.[name] !== undefined;
  }
  return outputIndex(output, name) !== -1;
}

/**
 * Column `column` of `relation`, a FROM/JOIN item of `resolution.scope`'s
 * select: a declared large column of a registry table, or the select-list
 * item a CTE or subquery outputs under that name.
 */
function relationColumn(
  relation: Relation,
  column: string,
  resolution: Resolution,
): LargeRead | undefined {
  const output = relationOutput(relation, resolution.scope);
  if (output) return carriedOutput(output, column, resolution);
  const table = relation.table?.table.identifier.name;
  if (table === undefined) {
    throw new QueryCompileError(
      `The large-grouping check cannot read column "${column}" of a FROM/JOIN item that is neither a table, a CTE nor a subquery.`,
    );
  }
  if (!LARGE_VALUE_COLUMN_SETS[table]?.has(column)) return undefined;
  return { relation: relationName(relation) ?? table, table, column };
}

/** A select that outputs rows under column names, read as a relation. */
type RelationOutput = {
  select: SelectQueryNode;
  /** The scope the select's names resolve in. */
  parent: Scope;
};

/** The CTE body or subquery `relation` reads, or `undefined` for a table. */
function relationOutput(
  relation: Relation,
  scope: Scope,
): RelationOutput | undefined {
  if (SelectQueryNode.is(relation.source)) {
    return { select: relation.source, parent: scope };
  }
  const table = relation.table;
  if (!table) return undefined;
  const name = table.table.identifier.name;
  const cte = cteInScope(name, scope);
  if (!cte) return undefined;
  if (!SelectQueryNode.is(cte.body)) {
    throw new QueryCompileError(
      `The large-grouping check cannot read CTE "${name}": its body is not a select.`,
    );
  }
  if (cte.hasColumnList) {
    throw new QueryCompileError(
      `The large-grouping check cannot read CTE "${name}" through its column list: name the outputs in its select list instead.`,
    );
  }
  return { select: cte.body, parent: scope };
}

/**
 * Position of output `name` in `output`: the select-list item aliased or
 * named `name` in the first branch; -1 when none is.
 */
function outputIndex(output: RelationOutput, name: string): number {
  return (output.select.selections ?? []).findIndex(
    ({ selection }) => outputName(selection) === name,
  );
}

/** The scope of `branch`, one branch of `output`. */
function outputScope(branch: SelectQueryNode, output: RelationOutput): Scope {
  return { select: branch, ctes: cteBodies(branch), parent: output.parent };
}

/**
 * Output `column` of every branch of `output`, each resolved in its own
 * select, outside the key's lambdas: the item at its position, or, when no
 * item names it, the column of the relation a `*` or `t.*` of that branch
 * expands to. Throws when neither has it, and for a UNION with a star in any
 * branch: a star expands to several outputs, so the position of a later
 * branch's item is not its index in the select list.
 */
function carriedOutput(
  output: RelationOutput,
  column: string,
  resolution: Resolution,
): LargeRead | undefined {
  const index = outputIndex(output, column);
  const branches = selectBranches(output.select);
  if (
    branches.length > 1 &&
    branches.some((branch) =>
      (branch.selections ?? []).some(
        ({ selection }) => starQualifier(selection) !== undefined,
      ),
    )
  ) {
    throw new QueryCompileError(
      `The large-grouping check cannot read column "${column}" of a UNION with a * or t.* in a branch: list the columns in every branch.`,
    );
  }
  if (resolution.resolving.has(output.select)) {
    throw new QueryCompileError(
      `The large-grouping check found a cycle resolving "${column}".`,
    );
  }
  resolution.resolving.add(output.select);
  try {
    for (const branch of branches) {
      const inBranch = {
        ...resolution,
        scope: outputScope(branch, output),
        lambdaParams: new Set<string>(),
      };
      const read =
        index === -1
          ? carriedThroughStar(branch, column, inBranch)
          : carriedItem(branch, index, column, inBranch);
      if (read) return read;
    }
    return undefined;
  } finally {
    resolution.resolving.delete(output.select);
  }
}

function carriedItem(
  branch: SelectQueryNode,
  index: number,
  column: string,
  resolution: Resolution,
): LargeRead | undefined {
  const item = branch.selections?.[index];
  if (!item) throw unresolved(column);
  return carriedRead(item.selection, resolution);
}

/** Column `column` of the one relation a star of `branch` expands to. */
function carriedThroughStar(
  branch: SelectQueryNode,
  column: string,
  resolution: Resolution,
): LargeRead | undefined {
  const owners = starRelations(branch, column, resolution.scope);
  if (owners.length !== 1) throw unresolved(column);
  return relationColumn(owners[0], column, resolution);
}

/**
 * The relations of `select` that have a column `name` and that a `*` or
 * `t.*` in its select list expands.
 */
function starRelations(
  select: SelectQueryNode,
  name: string,
  scope: Scope,
): Relation[] {
  const stars = (select.selections ?? [])
    .map(({ selection }) => starQualifier(selection))
    .filter((star) => star !== undefined);
  return selectRelations(select).filter(
    (relation) =>
      stars.some((star) => star === "*" || star === relationName(relation)) &&
      relationHasColumn(relation, name, scope),
  );
}

/** `select` and the selects it is UNIONed, INTERSECTed or EXCEPTed with. */
function selectBranches(select: SelectQueryNode): SelectQueryNode[] {
  return [
    select,
    ...(select.setOperations ?? []).map(({ expression }) => {
      if (!SelectQueryNode.is(expression)) {
        throw new QueryCompileError(
          "The large-grouping check cannot read a set-operation operand that is not a select.",
        );
      }
      return expression;
    }),
  ];
}

/** The output name of a select-list item: `x` for `… as x` and for `e.x`. */
function outputName(selection: OperationNode): string | undefined {
  if (isPlainAlias(selection)) return selection.alias.name;
  const reference = isRawReference(selection)
    ? selection.parameters[0]
    : selection;
  if (ReferenceNode.is(reference) && ColumnNode.is(reference.column)) {
    return reference.column.column.name;
  }
  return undefined;
}

/** `"*"` for a `*` select-list item, `"t"` for `t.*`, else `undefined`. */
function starQualifier(selection: OperationNode): string | undefined {
  if (SelectAllNode.is(selection)) return "*";
  const reference = isRawReference(selection)
    ? selection.parameters[0]
    : selection;
  if (
    !ReferenceNode.is(reference) ||
    (ColumnNode.is(reference.column) && reference.column.column.name !== "*")
  ) {
    return undefined;
  }
  return reference.table?.table.identifier.name ?? "*";
}

/** The operator a node writes: `=` for `OperatorNode =`, else `undefined`. */
function operatorText(node: OperationNode): string | undefined {
  return OperatorNode.is(node) ? node.operator.toLowerCase() : undefined;
}

/** The node-valued fields of `node`, arrays flattened. */
function childNodes(node: OperationNode): OperationNode[] {
  const children: OperationNode[] = [];
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child)) children.push(child);
    }
  }
  return children;
}

function isNode(value: unknown): value is OperationNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    typeof value.kind === "string"
  );
}

function unresolved(name: string): QueryCompileError {
  return new QueryCompileError(
    `The large-grouping check cannot resolve "${name}" in a GROUP BY, DISTINCT, LIMIT BY or PARTITION BY key to a column or alias: name a column of a FROM/JOIN item, a select-list alias or an ARRAY JOIN alias, not *.`,
  );
}
