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
 * A key's names resolve as ClickHouse resolves them, through `scopes.ts`
 * ({@link resolveColumn}), and carry:
 * - a lambda parameter of the key: nothing; its array argument is checked
 *   where it is passed;
 * - a select-list or ARRAY JOIN alias: what its expression carries where the
 *   key reads it;
 * - a table column: itself, when it is declared large;
 * - a CTE's or subquery's column: what its item carries in any set-operation
 *   branch, through a `*` or `t.*` too.
 *
 * A name that resolves to nothing, a column of a relation whose columns are
 * unknown or whose position a star hides, and a resolution cycle throw
 * `QueryCompileError`. `CteNamePlugin` rejects CTE column lists, and the
 * compiler the identifier `all`, which ClickHouse reads as GROUP BY ALL.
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
  UnaryOperationNode,
  ValueListNode,
  ValueNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import {
  ArrayIndexNode,
  GroupingSetsNode,
  ParametricAggregateNode,
  isRawReference,
  walkNodes,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import { LARGE_VALUE_COLUMN_SETS, SHORT_METADATA_KEYS } from "./schema";
import {
  columnReference,
  cteBodyFrame,
  lambdaFrame,
  nestedSelectFrame,
  resolveColumn,
  type Frame,
  type OutputColumn,
  type SelectFrame,
} from "./scopes";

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
 * Where a key's node is read: its frame (lambdas included), and the aliases
 * and selects on the resolution stack, so a cycle throws instead of
 * recursing.
 */
type KeyContext = { frame: Frame; resolving: ReadonlySet<object> };

/** Checks every select under `value`, each in its frame under `parent`. */
function checkSelects(value: unknown, parent: Frame | undefined): void {
  walkNodes(value, (node) => {
    if (!SelectQueryNode.is(node)) return;
    checkSelect(nestedSelectFrame(node, parent));
    return false;
  });
}

/** Checks the keys of `frame`'s select, then every select nested in it. */
function checkSelect(frame: SelectFrame): void {
  const { select } = frame;
  for (const { slot, key, positional } of groupingKeys(select)) {
    if (positional) assertNamesColumn(slot, key);
    assertNoLargeKey(slot, key, frame);
  }
  for (const [field, child] of Object.entries(select)) {
    checkSelects(child, field === "with" ? cteBodyFrame(frame) : frame);
  }
}

/** Throws `QueryCompileError` when `key`, read in `frame`, carries a large value. */
function assertNoLargeKey(
  slot: string,
  key: OperationNode,
  frame: SelectFrame,
): void {
  const read = carriedRead(key, { frame, resolving: new Set() });
  if (read) {
    throw new QueryCompileError(
      `${slot} key reads ${read.relation}.${read.column}, a large value of "${read.table}": its groups are unbounded in number and key length. Group by a bounded expression of it (a comparison, length(), has()), or compile with { allowLargeGroupings: true } only for a project shouldAllowLargeGroupings(projectId) allows (LANGFUSE_METADATA_BREAKDOWN_PROJECT_IDS), or at a call site that bounds the number of groups or the key length and says why.`,
    );
  }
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
  context: KeyContext,
): LargeRead | undefined {
  if (
    ValueNode.is(node) ||
    PrimitiveValueListNode.is(node) ||
    AndNode.is(node) ||
    OrNode.is(node)
  ) {
    return undefined;
  }
  if (ValueListNode.is(node)) return firstCarried(node.values, context);
  if (isRawReference(node)) return carriedRead(node.parameters[0], context);
  if (
    SelectAllNode.is(node) ||
    (ReferenceNode.is(node) && !ColumnNode.is(node.column))
  ) {
    throw unresolved("*");
  }
  const reference = columnReference(node);
  if (reference) {
    if (reference.column === "*") throw unresolved("*");
    return carriedColumn(reference.column, reference.qualifier, context);
  }
  if (BinaryOperationNode.is(node)) {
    const operator = operatorText(node.operator);
    if (operator === "->") return carriedByLambda(node, context);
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
      isTableColumn(node.arguments[0], context)
    ) {
      return undefined;
    }
    return firstCarried(node.arguments, context);
  }
  if (AggregateFunctionNode.is(node)) {
    if (NON_CARRYING_CALLS.has(node.func)) return undefined;
    return firstCarried(node.aggregated, context);
  }
  const custom: { kind: string } = node;
  if (ArrayIndexNode.is(custom) && isShortMetadataLookup(custom, context)) {
    return undefined;
  }
  if (ParametricAggregateNode.is(custom)) {
    if (NON_CARRYING_CALLS.has(custom.func.name)) return undefined;
    return firstCarried(custom.args, context);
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
  return firstCarried(childNodes(node), context);
}

function firstCarried(
  nodes: readonly OperationNode[],
  context: KeyContext,
): LargeRead | undefined {
  for (const node of nodes) {
    const read = carriedRead(node, context);
    if (read) return read;
  }
  return undefined;
}

/** `x -> body` / `(x, y) -> body`: the body, in the lambda's frame. */
function carriedByLambda(
  node: BinaryOperationNode,
  context: KeyContext,
): LargeRead | undefined {
  const frame = lambdaFrame(node, context.frame);
  if (!frame) {
    throw new QueryCompileError(
      "The large-grouping check cannot read a lambda parameter that is not a plain name.",
    );
  }
  return carriedRead(node.rightOperand, { ...context, frame });
}

/** What the column `qualifier.column` (or `column`) carries where `context` reads it. */
function carriedColumn(
  column: string,
  qualifier: string | undefined,
  context: KeyContext,
): LargeRead | undefined {
  const name = qualifier === undefined ? column : `${qualifier}.${column}`;
  const found = resolveColumn(
    column,
    qualifier,
    context.frame,
    context.resolving,
  );
  switch (found.kind) {
    case "lambdaParam":
      return undefined;
    case "alias":
    case "arrayJoinAlias":
      return carriedRead(found.expression, {
        frame: found.useSite,
        resolving: pushResolving(context.resolving, found.node, name),
      });
    case "output":
      return firstCarriedOutput(found.branches, context, name);
    case "tableColumn":
    case "opaque":
    case "missing":
      return carriedOutputColumn(found, context, name);
    case "unresolved":
      throw unresolved(name);
  }
}

/** The first large column any set-operation branch's output column carries. */
function firstCarriedOutput(
  branches: readonly OutputColumn[],
  context: KeyContext,
  name: string,
): LargeRead | undefined {
  for (const branch of branches) {
    const read = carriedOutputColumn(branch, context, name);
    if (read) return read;
  }
  return undefined;
}

/** What one relation column or branch item carries; throws for one it cannot read. */
function carriedOutputColumn(
  column: OutputColumn,
  context: KeyContext,
  name: string,
): LargeRead | undefined {
  switch (column.kind) {
    case "item":
      return carriedRead(column.expression, {
        frame: column.frame,
        resolving: pushResolving(context.resolving, column.frame.select, name),
      });
    case "output":
      return firstCarriedOutput(column.branches, context, name);
    case "tableColumn":
      return LARGE_VALUE_COLUMN_SETS[column.table]?.has(column.column)
        ? {
            relation: column.relation.alias ?? column.table,
            table: column.table,
            column: column.column,
          }
        : undefined;
    case "opaque":
      throw new QueryCompileError(
        `The large-grouping check cannot read "${name}" in a GROUP BY, DISTINCT, LIMIT BY or PARTITION BY key. ${column.reason} List its columns by name.`,
      );
    case "missing":
      throw unresolved(name);
  }
}

/** `resolving` plus `marker`; throws `QueryCompileError` when it is already there. */
function pushResolving(
  resolving: ReadonlySet<object>,
  marker: object,
  name: string,
): ReadonlySet<object> {
  if (resolving.has(marker)) {
    throw new QueryCompileError(
      `The large-grouping check found a cycle resolving "${name}".`,
    );
  }
  return new Set(resolving).add(marker);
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
  context: KeyContext,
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
      if (!isTableColumn(child, context)) tableColumns = false;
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
 * Whether `node` is `q.column` of a registry table: `q` names a FROM/JOIN
 * table, not a CTE, subquery or lambda parameter. An unqualified name is
 * not, whatever it resolves to.
 */
function isTableColumn(node: OperationNode, context: KeyContext): boolean {
  const reference = columnReference(node);
  return (
    reference?.qualifier !== undefined &&
    resolveColumn(reference.column, reference.qualifier, context.frame).kind ===
      "tableColumn"
  );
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
