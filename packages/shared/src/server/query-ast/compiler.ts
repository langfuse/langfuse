/* eslint-disable @repo/no-length-as-boolean */
import {
  AggregateFunctionNode,
  AliasNode,
  BinaryOperationNode,
  ColumnNode,
  CreateTableNode,
  CreateViewNode,
  DefaultQueryCompiler,
  FunctionNode,
  GroupByNode,
  IdentifierNode,
  InsertQueryNode,
  OperatorNode,
  ParensNode,
  RawNode,
  ReferenceNode,
  SelectAllNode,
  SelectQueryNode,
  SetOperationNode,
  TableNode,
  TupleNode,
  ValueNode,
  isOperationNodeSource,
  type CollateNode,
  type CommonTableExpressionNameNode,
  type CommonTableExpressionNode,
  type OperationNode,
  type OrderByItemNode,
  type PrimitiveValueListNode,
  type RootOperationNode,
  type SelectModifierNode,
  type SelectionNode,
  type ValueListNode,
} from "kysely";
import type { QueryId } from "kysely";
import { TupleParam } from "@clickhouse/client";

import {
  ArrayJoinNode,
  GroupingSetsNode,
  PLAIN_IDENTIFIER,
  TypedParam,
  asCustomNode,
  compileCustomNode,
  isRawReference,
  type ClickHouseSelectQueryNode,
  type GroupingSetsForm,
  type LimitByNode,
  type WithFillNode,
} from "./nodes";
import {
  QueryCompileError,
  TypeCompatibilityError,
  UnscopedRelationError,
} from "./errors";
import { selectRelations } from "./relations";
import {
  DATETIME_MAX_SECONDS,
  NUMERIC_BIND_TYPES,
  TABLE_BIND_TYPES,
  lookupTable,
} from "./schema";
import { assertTenancyStamped } from "./tenancy";
import { cteName } from "./ctes";
import { backtickQuoted } from "../clickhouse/clickhouseIdentifiers";

const ARRAY_JOIN_SQL: Record<ArrayJoinNode["variant"], string> = {
  default: "array join",
  left: "left array join",
  inner: "inner array join",
};

const TUPLE_INDEX = /^[1-9][0-9]*$/;

/** The misplaced-{@link GroupingSetsNode} error per form, naming its helper. */
const GROUPING_SETS_PLACEMENT_ERRORS: Record<GroupingSetsForm, string> = {
  sets: "GROUPING SETS compiles only as the one item of a GROUP BY: write .groupBy((eb) => [groupingSets([...])]) and put every key into a set.",
  rollup:
    "ROLLUP compiles only as the one item of a GROUP BY: write .groupBy((eb) => [rollup([...])]) and put every key into it.",
  cube: "CUBE compiles only as the one item of a GROUP BY: write .groupBy((eb) => [cube([...])]) and put every key into it.",
};

/**
 * A {@link GroupingSetsNode} compiles only as the one item of a GROUP BY.
 * `ancestors` is the compiler's node stack, innermost last, read before the
 * GroupingSetsNode itself is pushed:
 * - `at(-1)` is the GroupByItemNode wrapping it;
 * - `at(-2)` must be a GroupByNode with one item. Chained `.groupBy()` calls
 *   merge into that one GroupByNode, so they count as more items.
 *
 * Anywhere else it is not ClickHouse SQL, and the error names the node's form
 * and its helper:
 * - in a select list, WHERE, HAVING or ORDER BY;
 * - inside a set of its own;
 * - beside a plain key (`group by a, grouping sets ((b))`, `group by a, rollup(b)`).
 */
function assertGroupingSetsPlacement(
  node: GroupingSetsNode,
  ancestors: ReadonlyArray<OperationNode>,
): void {
  const groupBy = ancestors.at(-2);
  if (groupBy && GroupByNode.is(groupBy) && groupBy.items.length === 1) {
    return;
  }
  throw new QueryCompileError(GROUPING_SETS_PLACEMENT_ERRORS[node.form]);
}

/**
 * Operators ClickHouse parses as operators. Kysely also builds others that
 * ClickHouse reads as SQL text: `#` opens a line comment. `and` and `or` stay
 * out: they compile as AndNode / OrNode, which the tenancy AND brackets.
 */
const CLICKHOUSE_OPERATORS = new Set([
  "=",
  "==",
  "!=",
  "<>",
  "<",
  "<=",
  ">",
  ">=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "||",
  "not",
  "in",
  "not in",
  "is",
  "is not",
  "like",
  "not like",
  "ilike",
  "not ilike",
  "between",
  "exists",
  "not exists",
  "->",
]);

const DATE_WRAPPER_FNS = new Set([
  "toDate",
  "toDateTime",
  "toStartOfMinute",
  "toStartOfHour",
  "toStartOfDay",
  "toStartOfMonth",
  "toStartOfYear",
]);

// Interning key for a bound value: equal keys share one placeholder within a
// compile, so values the client would send differently need different keys at
// any depth. The key is one `JSON.stringify` over a tagged tree: stringifying
// the value itself renders a JS `Map` as `{}` and a nested `Date` as its ISO
// string, and joining element keys by hand lets a string forge a delimiter.
function canonicalParamValue(value: unknown): string {
  return JSON.stringify(canonicalParamTree(value));
}

// Only strings, numbers and arrays of them, so a raw `Map` or `Date` cannot
// reach `JSON.stringify` and collapse to `{}` or a string.
type ParamKeyTree = string | number | readonly ParamKeyTree[];

function canonicalParamTree(value: unknown): ParamKeyTree {
  if (value instanceof TypedParam) {
    return ["typed", value.type, canonicalParamTree(value.value)];
  }
  if (value instanceof Date) return ["d", value.getTime()];
  if (value instanceof TupleParam) {
    return ["t", value.values.map(canonicalParamTree)];
  }
  if (Array.isArray(value)) return ["a", value.map(canonicalParamTree)];
  // A Map(...) bind: a JS `Map`, or a plain object such as `{ k: "a" }`.
  if (value instanceof Map) {
    return [
      "m",
      [...value].map(([k, v]) => [
        canonicalParamTree(k),
        canonicalParamTree(v),
      ]),
    ];
  }
  if (value !== null && typeof value === "object") {
    return [
      "o",
      Object.entries(value).map(([k, v]) => [k, canonicalParamTree(v)]),
    ];
  }
  return [typeof value, String(value)];
}

// `DateTime('<zone>')`, the only `DateTime` bind type `BIND_TYPE` yields; not
// `DateTime64`.
const DATETIME_BIND = /^DateTime\(/;
const DATETIME_ARRAY_BIND = /^Array\((DateTime\(.*\))\)$/;

// A Date binds as the `YYYY-MM-DD hh:mm:ss.sss` UTC wall-clock string that
// ingestion writes (`toClickhouseDateTime`). ClickHouse parses both in the
// column's timezone (the server's unless the type names one), so binds line
// up with stored rows on any server timezone.
// The string form also covers instants before 1970. A `DateTime` bind takes
// `YYYY-MM-DD hh:mm:ss`: ClickHouse rejects the milliseconds there. Each
// element of an `Array(DateTime(…))` bind follows the same rule.
function serializeParamValue(value: unknown, type: string): unknown {
  if (value instanceof TypedParam) return value.value;
  const element = DATETIME_ARRAY_BIND.exec(type)?.[1];
  if (Array.isArray(value) && element) {
    return value.map((item) => serializeParamValue(item, element));
  }
  if (value instanceof Date) {
    const utc = value.toISOString().replace("T", " ").replace("Z", "");
    if (!DATETIME_BIND.test(type)) return utc;
    assertDateTimeSeconds(value, type);
    return utc.slice(0, 19);
  }
  return value;
}

/**
 * Throws `QueryCompileError` unless `date` is a whole second in the
 * `DateTime` range (1970-01-01 00:00:00 to 2106-02-07 06:28:15 UTC). The
 * caller rounds or clamps a bound, since only it knows which rows the
 * comparison should keep.
 */
function assertDateTimeSeconds(date: Date, type: string): void {
  const seconds = date.getTime() / 1000;
  if (
    Number.isInteger(seconds) &&
    seconds >= 0 &&
    seconds <= DATETIME_MAX_SECONDS
  ) {
    return;
  }
  throw new QueryCompileError(
    `${date.toISOString()} does not fit ${type}: bind a whole second from ${new Date(0).toISOString()} to ${new Date(DATETIME_MAX_SECONDS * 1000).toISOString()}; round or clamp the bound first.`,
  );
}

function inferClickHouseType(value: unknown): string {
  if (value instanceof Date) return "DateTime64(3)";
  if (value instanceof TupleParam) {
    return `Tuple(${value.values.map(inferClickHouseType).join(", ")})`;
  }
  if (Array.isArray(value)) {
    return `Array(${inferArrayElementType(value)})`;
  }
  if (typeof value === "string") return "String";
  if (typeof value === "boolean") return "UInt8";
  if (typeof value === "number") {
    return Number.isInteger(value) ? "Int64" : "Float64";
  }
  if (typeof value === "bigint") return "Int64";
  return "String";
}

/**
 * The element type of an untyped array bind: the first element's, except
 * that a list of numbers with any decimal is `Float64` (`[4, 4.5]` would not
 * parse as `Array(Int64)`).
 */
function inferArrayElementType(values: readonly unknown[]): string {
  if (values.length === 0) return "String";
  const isNumberList = values.every((v) => typeof v === "number");
  if (isNumberList && values.some((v) => !Number.isInteger(v))) {
    return "Float64";
  }
  return inferClickHouseType(values[0]);
}

/**
 * Bind types of the innermost CTE named like `table`, else of its registry
 * table. Any other name throws; `compileClickhouseQuery` rejects it earlier,
 * in `ctes.ts`.
 */
function relationBindTypes(
  table: TableNode,
  scopes: readonly SelectScope[],
): RelationBindTypes {
  const name = table.table.identifier.name;
  for (const scope of [...scopes].reverse()) {
    const cte = scope.cte(name);
    if (cte) return cte;
  }
  const columns = TABLE_BIND_TYPES[name];
  if (!columns) {
    throw new UnscopedRelationError(
      `"${name}" is not a registry table or a CTE in scope; compile through compileClickhouseQuery(), whose CteNamePlugin (ctes.ts) rejects it.`,
    );
  }
  return columns;
}

/**
 * Aggregates whose result has the type of their first argument. Others change
 * it (`count`/`uniq` → UInt64, `sum` widens, `avg`/`median` → Float64), so
 * their output falls back like any computed column.
 */
const TYPE_PRESERVING_AGGREGATES = new Set([
  "min",
  "max",
  "any",
  "anyLast",
  "argMin",
  "argMax",
]);

/**
 * `sum` and `avg` fail in ClickHouse on a String or Map argument, so the
 * compiler rejects one up front. Lower-case names only: the allowlist pass
 * (`functionGuard.ts`) rejects `SUM` before the compiler sees it.
 */
const NUMERIC_AGGREGATES = new Set(["sum", "avg"]);

/** The operand whose type `node` keeps: the first argument of a type-preserving aggregate, else `node`. */
function typePreservedOperand(node: OperationNode): OperationNode {
  if (AggregateFunctionNode.is(node) && !node.over) {
    return TYPE_PRESERVING_AGGREGATES.has(node.func) && node.aggregated[0]
      ? node.aggregated[0]
      : node;
  }
  if (FunctionNode.is(node)) {
    return TYPE_PRESERVING_AGGREGATES.has(node.func) && node.arguments[0]
      ? node.arguments[0]
      : node;
  }
  return node;
}

/**
 * Column name and qualifier of a column operand. Kysely parses `"start_time"`
 * to a bare ColumnNode and `"e.start_time"` to a ReferenceNode carrying the
 * table, so only the latter has a qualifier. `sql.ref(…)` wraps either in a
 * RawNode with no SQL of its own.
 */
function columnReference(
  node: OperationNode,
): { column: string; qualifier: string | undefined } | undefined {
  if (isRawReference(node)) return columnReference(node.parameters[0]);
  if (ColumnNode.is(node)) {
    return { column: node.column.name, qualifier: undefined };
  }
  if (ReferenceNode.is(node) && ColumnNode.is(node.column)) {
    return {
      column: node.column.column.name,
      qualifier: node.table?.table.identifier.name,
    };
  }
  return undefined;
}

/**
 * The leading name of a reference's table part: `t` for `t.col`, and `e` for
 * `e.skills_available.skillName`, whose table part is `e.skills_available`.
 */
function qualifierOf(table: TableNode): string {
  return table.table.schema?.name ?? table.table.identifier.name;
}

/** `asc` / `desc`, as Kysely builds the direction of `orderBy("t.x", "desc")`. */
function isRawDirection(node: OperationNode): boolean {
  if (!RawNode.is(node) || node.parameters.length > 0) return false;
  const [text] = node.sqlFragments;
  return text === "asc" || text === "desc";
}

type SelectScope = {
  /** Bind types of the output columns of the CTE `name` this SELECT's WITH declares, or undefined if it declares none. */
  cte: (name: string) => RelationBindTypes | undefined;
  /** FROM/JOIN names and aliases → the relation's column bind types. */
  relations: Map<string, RelationBindTypes>;
  /**
   * This SELECT's output aliases → the expression each names, `null` for an
   * ARRAY JOIN alias, whose element binds by value. ClickHouse resolves an
   * unqualified name to an alias before a relation's column.
   */
  aliases: Map<string, OperationNode | null>;
  /**
   * The output alias whose own expression is being compiled. Inside it, that
   * name reads the relations: `sumIf(total_cost, total_cost > 1) AS total_cost`.
   */
  compilingAlias?: string;
  /** FROM items plus JOINs, subqueries and CTE reads included; ARRAY JOIN is not one. */
  relationCount: number;
};

/** Opt-ins of one compile; every option is off by default. */
export type ClickhouseCompileOptions = {
  /**
   * The root SELECT's output aliases may be any non-empty, NUL-free text,
   * written quoted and escaped when not a plain identifier. For a query whose
   * column names are data, such as the batch export, where ClickHouse writes
   * the score names as the file's columns. Every other name stays a plain
   * identifier (DR-007).
   */
  quotedOutputAliases?: boolean;
  /**
   * GROUP BY, DISTINCT, LIMIT BY and PARTITION BY keys may carry a metadata
   * value or payload column (`largeGroupings.ts`). Set it only for a project
   * on `LANGFUSE_METADATA_BREAKDOWN_PROJECT_IDS`, or at a call site that
   * bounds the number of groups or the key length and says why.
   */
  allowLargeGroupings?: boolean;
};

/**
 * ClickHouse SQL compiler. Identifier quoting is omitted so `clickhouse format`
 * matches the golden snapshots (unquoted identifiers). Parameters are named
 * `{pN:Type}` binds, interned by (type, value) so repeated values collapse to a
 * single placeholder, matching the named `{projectId:String}` style once the
 * golden harness's param normalizer runs.
 *
 * Example — a UNION whose two branches both filter `project_id = 'p'`:
 *
 *     ... WHERE project_id = {p1:String} ... UNION ALL ... WHERE project_id = {p1:String}
 *
 * One `{p1:String}` bind is emitted and reused across both branches, not
 * separate `{p1:String}` / `{p2:String}` bound to the same value.
 *
 * ARRAY JOIN and LIMIT BY ride as extra fields on the select node as real
 * {@link ArrayJoinNode} / {@link LimitByNode} operation nodes.
 */
export class ClickHouseQueryCompiler extends DefaultQueryCompiler {
  namedParameters: Record<string, unknown> = {};
  private intern = new Map<string, string>();
  /**
   * ClickHouse type taken from the compared column (registry bind type) while
   * visiting a binary operation. Falls back to JS-value inference when no
   * column is in scope.
   */
  private pendingBindType: OperandBindType | undefined;
  /**
   * The SELECTs enclosing the node being compiled, innermost last. A column
   * operand looks up its table here to pick its registry bind type.
   */
  private selectScopes: SelectScope[] = [];
  /**
   * Parameters of the `->` lambdas enclosing the node being compiled. `x` and
   * `x.1` in `arrayExists(x -> x.1 = 'a', arr)` read the array element, which
   * binds by value.
   */
  private lambdaParams: string[] = [];
  /**
   * Set while visiting the column of a qualified reference, so
   * {@link visitColumn} does not check it as bare. Reset by that visit.
   */
  private visitingQualifiedColumn = false;
  /** Raw `asc` / `desc` nodes in an ORDER BY item's direction slot. */
  private readonly directions = new WeakSet<OperationNode>();
  /**
   * The `expr as name` of the root SELECT's select-list item being compiled,
   * set only under {@link ClickhouseCompileOptions.quotedOutputAliases}, so
   * {@link visitAlias} can tell that alias from any other. Cleared after the
   * item.
   */
  private outputAlias: AliasNode | undefined;

  /** Placeholders are named `<paramPrefix>1`, `<paramPrefix>2`, … */
  constructor(
    private readonly paramPrefix = "p",
    private readonly options: ClickhouseCompileOptions = {},
  ) {
    super();
    // A `CustomNode` (nodes.ts) is a kind Kysely's dispatch cannot reach and
    // Kysely has no public hook to register one, so we patch its protected
    // readonly visitNode/nodeStack to route each to `compileCustomNode`. Kysely
    // is pinned to 0.29.9 for this; see README.md ("upgrade hazard").
    const parentVisit = this.visitNode.bind(this);
    // Anti-pattern: cast through `unknown` once to reassign Kysely's readonly
    // `visitNode` and read `nodeStack`.
    const self = this as unknown as {
      visitNode: (node: OperationNode) => void;
      nodeStack: OperationNode[];
    };
    self.visitNode = (node: OperationNode) => {
      const custom = asCustomNode(node);
      if (!custom) return parentVisit(node);
      if (GroupingSetsNode.is(custom)) {
        assertGroupingSetsPlacement(custom, self.nodeStack);
      }
      self.nodeStack.push(node);
      compileCustomNode(
        custom,
        (child) => this.visitNode(child),
        (sql) => this.append(sql),
      );
      self.nodeStack.pop();
    };
  }

  compileQuery(node: RootOperationNode, queryId: QueryId) {
    this.namedParameters = {};
    this.intern = new Map();
    this.selectScopes = [];
    this.lambdaParams = [];
    this.outputAlias = undefined;
    assertTenancyStamped(node);
    return super.compileQuery(node, queryId);
  }

  /**
   * SQL text of one standalone expression, on a fresh compiler. The caller
   * checks the tree is relation-free. A bind throws: the text is spliced into
   * a query whose parameters this compiler does not own.
   */
  compileExpression(node: OperationNode): string {
    this.visitNode(node);
    if (Object.keys(this.namedParameters).length > 0) {
      throw new QueryCompileError(
        "A standalone expression cannot bind parameters; inline the value or build the whole query on the AST.",
      );
    }
    return this.getSql();
  }

  /**
   * The WHERE of `node` as SQL, on a fresh compiler.
   *
   * Input: a select the plugin chain of `compileClickhouseCondition` returned.
   *
   * Output: `{ sql, params }` of its WHERE only; values take bind types from
   * the FROM relations, as in a full compile.
   *
   * Errors: `node` was not stamped by the tenancy pass, or has no WHERE.
   * The caller checks the condition is relation-free and that no pass
   * changed more than the WHERE.
   */
  compileCondition(node: SelectQueryNode): {
    sql: string;
    params: Record<string, unknown>;
  } {
    assertTenancyStamped(node);
    if (!node.where) {
      throw new QueryCompileError("compileCondition needs a WHERE clause.");
    }
    this.selectScopes.push(this.selectScopeOf(node, []));
    try {
      this.visitNode(node.where.where);
    } finally {
      this.selectScopes.pop();
    }
    return { sql: this.getSql(), params: { ...this.namedParameters } };
  }

  /**
   * Kysely writes unary minus without a space, so before an operand that
   * starts with `-` (`-1`, `-x`) it would write the comment `--`. Reporting
   * no operator as minus makes Kysely space every unary operator: `- -1`.
   */
  protected override isMinusOperator(
    _node: OperationNode,
  ): _node is OperatorNode {
    return false;
  }

  protected override visitOperator(node: OperatorNode): void {
    if (!CLICKHOUSE_OPERATORS.has(node.operator)) {
      throw new UnscopedRelationError(
        `Operator "${node.operator}" is rejected: ClickHouse does not parse it as an operator. Use a function from extensions.ts or eb.fn.`,
      );
    }
    super.visitOperator(node);
  }

  // Emit identifiers unquoted. `clickhouse format` normalizes to unquoted
  // identifiers, so returning empty wrappers is what keeps raw compiler output
  // byte-comparable with the golden snapshots. Dropping the quotes is safe
  // because compileUnwrappedIdentifier accepts plain identifiers only.
  protected override getLeftIdentifierWrapper(): string {
    return "";
  }

  protected override getRightIdentifierWrapper(): string {
    return "";
  }

  /**
   * Every identifier (column, table, schema, alias, CTE name, `sql.ref`) is
   * written unquoted, so a name that is not a plain identifier
   * would be raw SQL: the alias `x from scores --` comments out the tenancy
   * predicate after it.
   */
  protected override compileUnwrappedIdentifier(node: IdentifierNode): void {
    assertPlainName(
      "Identifier",
      node.name,
      "Rename it, or list the columns instead of a star.",
    );
    if (isAllKeyword(node.name)) {
      throw new QueryCompileError(
        `Identifier "${node.name}" is rejected: unquoted, ClickHouse reads it as the ALL keyword in GROUP BY, LIMIT BY and ORDER BY ("group by all" groups by every non-aggregate output). Rename it.`,
      );
    }
    super.compileUnwrappedIdentifier(node);
  }

  /**
   * A positive integer after a qualifier is ClickHouse tuple element access,
   * not a column: `x.1` in `mapFilter(x -> positionCaseInsensitive(x.1, …), m)`
   * reads the key of map entry `x`. It is written as is; every other column
   * name goes through {@link compileUnwrappedIdentifier}.
   */
  protected override visitReference(node: ReferenceNode): void {
    if (
      node.table &&
      ColumnNode.is(node.column) &&
      TUPLE_INDEX.test(node.column.column.name)
    ) {
      this.assertQualifierResolves(qualifierOf(node.table));
      this.visitNode(node.table);
      this.append(`.${node.column.column.name}`);
      return;
    }
    if (!node.table) {
      super.visitReference(node);
      return;
    }
    this.assertQualifierResolves(qualifierOf(node.table));
    this.visitNode(node.table);
    this.append(".");
    this.visitingQualifiedColumn = true;
    try {
      this.visitNode(node.column);
    } finally {
      this.visitingQualifiedColumn = false;
    }
  }

  /**
   * ClickHouse binds an unqualified column of a SELECT with several relations
   * to the left-most one that has it, without an ambiguity error. There, a
   * bare name must be an enclosing lambda's parameter or an output alias of
   * that SELECT, ARRAY JOIN aliases included; anything else throws. An alias
   * read inside its own expression reads the relations, so
   * `max(timestamp) AS timestamp` and `ARRAY JOIN tags AS tags` throw too.
   * Each SELECT is checked against its own relations: a single-relation
   * subquery may use bare names.
   */
  protected override visitColumn(node: ColumnNode): void {
    if (!this.visitingQualifiedColumn) {
      this.assertBareNameResolves(node.column.name);
    }
    this.visitingQualifiedColumn = false;
    super.visitColumn(node);
  }

  /**
   * Raw SQL compiles only in the shapes Kysely builds for builder calls: a
   * column reference (`sql.ref("t.x")`) and an ORDER BY direction (`asc` /
   * `desc`). Any other raw SQL (`` sql`…` ``, `sql.raw`, `sql.lit`, `sql.id`,
   * `sql.table`, `sql.join`) writes text the passes cannot read, which can
   * read a relation unscoped or leave its slot.
   */
  protected override visitRaw(node: RawNode): void {
    if (!isRawReference(node) && !this.directions.has(node)) {
      throw new UnscopedRelationError(
        "Raw SQL is rejected: only sql.ref(...) and an ORDER BY direction compile. Use builder expressions, a function from extensions.ts (or eb.fn for one on the allowlist), sql.ref(...) for a column, literal(...) / typedValue(...) / emptyMap() for a constant, or a bound value.",
      );
    }
    super.visitRaw(node);
  }

  protected override visitOrderByItem(node: OrderByItemNode): void {
    if (node.direction && isRawDirection(node.direction)) {
      this.directions.add(node.direction);
    }
    super.visitOrderByItem(node);
  }

  /** `modifyFront` / `modifyEnd` write raw SQL before or after a select. */
  protected override visitSelectModifier(node: SelectModifierNode): void {
    if (node.rawModifier) {
      throw new UnscopedRelationError(
        "modifyFront/modifyEnd are rejected: raw text before or after a select can rewrite what the tenancy pass scoped. Express the clause with the builder or an extensions.ts helper.",
      );
    }
    super.visitSelectModifier(node);
  }

  private assertBareNameResolves(name: string): void {
    const scope = this.selectScopes.at(-1);
    if (!scope || scope.relationCount <= 1) return;
    if (this.resolvesToLambdaOrAlias(name, scope)) return;
    throw new QueryCompileError(
      `Column "${name}" is unqualified in a SELECT that reads ${scope.relationCount} relations; ClickHouse would bind it to the left-most relation that has it. Qualify it with its relation's alias, e.g. "<alias>.${name}".`,
    );
  }

  /**
   * The qualifier of `q.x` must name a relation in scope, a lambda parameter
   * or an output alias. Otherwise `q` is a bare column and `.x` its subcolumn
   * or tuple element (`metadata.keys`, `tags.1`). A SELECT with one relation
   * reads that from its relation, so `q` must be one of its registry columns;
   * with several, ClickHouse reads it from the left-most relation that has `q`.
   */
  private assertQualifierResolves(qualifier: string): void {
    const scope = this.selectScopes.at(-1);
    if (!scope || scope.relationCount === 0) return;
    if (this.selectScopes.some((s) => s.relations.has(qualifier))) return;
    if (this.resolvesToLambdaOrAlias(qualifier, scope)) return;
    if (scope.relationCount === 1) {
      if (this.relationHasColumn(scope, qualifier)) return;
      throw new QueryCompileError(
        `Qualifier "${qualifier}" names no relation, registry column, lambda parameter or output alias of its SELECT. Qualify the column with an alias the query declares, join the relation it reads, or add the column to the registry in schema.ts.`,
      );
    }
    throw new QueryCompileError(
      `Qualifier "${qualifier}" names no relation of a SELECT that reads ${scope.relationCount} relations; as a column, ClickHouse would read it from the left-most relation that has it. Qualify it with its relation's alias, e.g. "<alias>.${qualifier}".`,
    );
  }

  /** An opaque relation counts as lacking the column, so the check fails closed. */
  private relationHasColumn(scope: SelectScope, column: string): boolean {
    return [...scope.relations.values()].some(
      (columns) =>
        !(columns instanceof OpaqueRelation) && Object.hasOwn(columns, column),
    );
  }

  private resolvesToLambdaOrAlias(name: string, scope: SelectScope): boolean {
    if (this.lambdaParams.includes(name)) return true;
    return scope.aliases.has(name) && scope.compilingAlias !== name;
  }

  /**
   * Function and aggregate names are written verbatim, so a name that is not
   * a plain identifier would be raw SQL: `fn("tuple(e.input), f")` emits
   * `tuple(e.input), f(…)`.
   */
  protected override visitFunction(node: FunctionNode): void {
    assertPlainName("Function", node.func, "Rename it.");
    super.visitFunction(node);
  }

  protected override visitAggregateFunction(node: AggregateFunctionNode): void {
    assertPlainName("Aggregate function", node.func, "Rename it.");
    this.assertNumericArguments(node);
    super.visitAggregateFunction(node);
  }

  /**
   * Rejects `sum()` / `avg()` over a column whose own relation types it
   * non-numeric, resolved as a comparison bind's column is:
   * - `t.metadata` over `scores as t` (a Map) throws `TypeCompatibilityError`;
   * - `x.metadata` over a CTE `x` selecting `value AS metadata` (Float64) passes;
   * - an argument with no column type (expression, computed output, opaque relation) passes.
   */
  private assertNumericArguments(node: AggregateFunctionNode): void {
    if (!NUMERIC_AGGREGATES.has(node.func)) return;
    for (const argument of node.aggregated) {
      const ref = columnReference(argument);
      // Not a column (an expression, function call, literal, raw SQL or `t.*`): ClickHouse checks it.
      if (!ref) continue;
      const bindType = this.columnBindType(ref.column, ref.qualifier);
      if (typeof bindType !== "string" || NUMERIC_BIND_TYPES.has(bindType)) {
        continue;
      }
      const name = ref.qualifier
        ? `${ref.qualifier}.${ref.column}`
        : ref.column;
      throw new TypeCompatibilityError(
        `Aggregate ${node.func}() is not compatible with ${bindType} column "${name}"`,
      );
    }
  }

  /**
   * ClickHouse parses only a string literal after `collate`; the name is
   * written verbatim, so no collation compiles to valid SQL.
   */
  protected override visitCollate(node: CollateNode): void {
    throw new QueryCompileError(
      `Collation "${node.collation.name}" is not supported: ClickHouse expects a string literal after collate.`,
    );
  }

  /**
   * Every string the compiler inlines (`literal(...)`) passes here.
   * Kysely doubles `'` but leaves `\`, which ClickHouse reads as an escape:
   * `'a\'` would not end the string, and the next literal's text would run
   * as SQL.
   */
  protected override sanitizeStringLiteral(value: string): string {
    if (value.includes("\\")) {
      throw new QueryCompileError(
        `An inlined string literal holds a backslash, which ClickHouse reads as an escape: ${value}. Bind the value instead.`,
      );
    }
    return super.sanitizeStringLiteral(value);
  }

  /** `eb.ref(col, "->>$")` writes `->` / `->>`, which ClickHouse cannot parse. */
  protected override visitJSONReference(): void {
    throw new QueryCompileError(
      "JSON references (eb.ref(col, '->')) are not supported: ClickHouse has no -> or ->> operator. Use a function from extensions.ts or eb.fn.",
    );
  }

  /** `eb.jsonPath()` inlines its keys into a string literal unchecked. */
  protected override visitJSONPath(): void {
    throw new QueryCompileError(
      "JSON paths (eb.jsonPath()) are not supported. Bind the path as a value instead.",
    );
  }

  protected override appendValue(parameter: unknown): void {
    this.append(this.bindValue(parameter, this.pendingBindType));
  }

  /**
   * While visiting `column <op> value`, bind the value with the column's
   * registry type so an integer compared to a Float column still emits
   * `{p:Float64}` rather than inferred `{p:Int64}`.
   */
  /**
   * Kysely accepts any expression as a binary operator. A reference there
   * writes a bare keyword such as `or`, which escapes the tenancy predicate.
   */
  protected override visitBinaryOperation(node: BinaryOperationNode): void {
    if (!OperatorNode.is(node.operator)) {
      throw new UnscopedRelationError(
        `The ${node.operator.kind} in an operator slot is not an operator. Pass the operator as a string.`,
      );
    }
    const params = lambdaParams(node);
    if (params) this.lambdaParams.push(...params);
    const columnType = params
      ? undefined
      : (this.bindTypeOfColumnOperand(node.leftOperand) ??
        this.bindTypeOfColumnOperand(node.rightOperand));
    const previous = this.pendingBindType;
    // A lambda body's values are not compared to the enclosing operand.
    if (params) this.pendingBindType = undefined;
    else if (columnType) this.pendingBindType = columnType;
    try {
      super.visitBinaryOperation(node);
    } finally {
      if (params) this.lambdaParams.length -= params.length;
      this.pendingBindType = previous;
    }
  }

  /**
   * ClickHouse `IN` takes a single `Array(T)` bind, not a parenthesized list of
   * scalar binds. So `col IN (1, 2, 3)` compiles to `col IN ({p:Array(Int64)})`
   * — one array parameter — which is also the shape the existing production SQL
   * (e.g. the scores list query) already relies on. `T` is the compared
   * column's registry type, including when that type is already `Array(...)`.
   */
  protected override visitPrimitiveValueList(
    node: PrimitiveValueListNode,
  ): void {
    const values = [...node.values];
    this.append("(");
    this.append(this.bindValue(values, this.arrayBindType(values)));
    this.append(")");
  }

  /**
   * A list of `literal(...)` items is inlined, `('a', 'b')`; a list of bound
   * values binds as one array. Mixing the two is rejected: one array bind
   * would carry the code constants as params.
   */
  protected override visitValueList(node: ValueListNode): void {
    assertNotMixedValueList(node);
    if (node.values.some(isImmediateValue)) {
      super.visitValueList(node);
      return;
    }
    const values = node.values.map((v) =>
      ValueNode.is(v) ? v.value : undefined,
    );
    if (values.every((v) => v !== undefined)) {
      this.append("(");
      this.append(this.bindValue(values, this.arrayBindType(values)));
      this.append(")");
      return;
    }
    super.visitValueList(node);
  }

  /**
   * A tuple of values compared to a tuple of columns,
   * `(e.trace_id, e.span_id) in ((?, ?))`, binds each value with the type of
   * the column at its position.
   */
  protected override visitTuple(node: TupleNode): void {
    const pending = this.pendingBindType;
    if (
      !isTupleBindType(pending) ||
      pending.tuple.length !== node.values.length
    ) {
      super.visitTuple(node);
      return;
    }
    this.append("(");
    node.values.forEach((value, index) => {
      if (index > 0) this.append(", ");
      this.pendingBindType = pending.tuple[index];
      this.visitNode(value);
    });
    this.pendingBindType = pending;
    this.append(")");
  }

  private arrayBindType(values: unknown[]): OperandBindType {
    if (typeof this.pendingBindType === "string") {
      return `Array(${this.pendingBindType})`;
    }
    return this.pendingBindType ?? inferClickHouseType(values);
  }

  protected override visitSelectQuery(node: SelectQueryNode): void {
    // A surrounding `column <op> (SELECT …)` must not type this select's
    // own LIMIT / OFFSET / literals with the outer column's bind type, so we
    // clear the pending bind type across the (forked) body and restore it after.
    const previousBindType = this.pendingBindType;
    this.pendingBindType = undefined;
    this.selectScopes.push(this.selectScopeOf(node, this.selectScopes));
    try {
      this.visitSelectQueryBody(node);
    } finally {
      this.selectScopes.pop();
      this.pendingBindType = previousBindType;
    }
  }

  protected override visitSelection(node: SelectionNode): void {
    const scope = this.selectScopes.at(-1);
    const { selection } = node;
    if (
      !scope ||
      !AliasNode.is(selection) ||
      !IdentifierNode.is(selection.alias)
    ) {
      super.visitSelection(node);
      return;
    }
    scope.compilingAlias = selection.alias.name;
    // The root SELECT is the only scope on the stack while its select list
    // compiles; subqueries, CTE bodies and set-operation operands push their own.
    const rootOutput =
      this.options.quotedOutputAliases === true &&
      this.selectScopes.length === 1;
    if (rootOutput) this.outputAlias = selection;
    try {
      super.visitSelection(node);
    } finally {
      scope.compilingAlias = undefined;
      if (rootOutput) this.outputAlias = undefined;
    }
  }

  /**
   * Under {@link ClickhouseCompileOptions.quotedOutputAliases}, a root output
   * alias that is not a plain identifier is written quoted and escaped:
   * `as Answer Relevance` → ``as `Answer Relevance` ``. So is `all`, which
   * unquoted would be the ALL keyword, so a score named "all" still exports.
   * Every other alias, and a plain output alias, compiles as usual.
   */
  protected override visitAlias(node: AliasNode): void {
    if (
      node !== this.outputAlias ||
      !IdentifierNode.is(node.alias) ||
      (PLAIN_IDENTIFIER.test(node.alias.name) && !isAllKeyword(node.alias.name))
    ) {
      super.visitAlias(node);
      return;
    }
    this.visitNode(node.node);
    this.append(` as ${quotedOutputAlias(node.alias.name)}`);
  }

  /**
   * What one SELECT makes visible to the columns compiled inside it: the CTEs
   * its WITH declares, each FROM/JOIN name or alias mapped to the column bind
   * types of the relation it reads, and its output aliases.
   */
  private selectScopeOf(
    node: SelectQueryNode,
    enclosing: readonly SelectScope[],
  ): SelectScope {
    const scope: SelectScope = {
      cte: this.cteLookup(node, enclosing),
      relations: new Map(),
      aliases: new Map(),
      relationCount: selectRelations(node).length,
    };
    for (const { selection } of node.selections ?? []) {
      if (AliasNode.is(selection) && IdentifierNode.is(selection.alias)) {
        scope.aliases.set(selection.alias.name, selection.node);
      }
    }
    for (const arrayJoin of (node as ClickHouseSelectQueryNode).arrayJoins ??
      []) {
      for (const { alias } of arrayJoin.items) {
        if (!scope.aliases.has(alias.name)) scope.aliases.set(alias.name, null);
      }
    }
    const scopes = [...enclosing, scope];
    for (const { source, table, alias } of selectRelations(node)) {
      const columns = table
        ? relationBindTypes(table, scopes)
        : this.outputBindTypes(source, scopes);
      // A table, aliased or not, is reachable by its name:
      // `FROM traces` and `FROM traces AS t` both register `traces`.
      if (table) {
        scope.relations.set(table.table.identifier.name, columns);
      }
      // An aliased relation is also reachable by its alias: `FROM traces AS t`
      // registers `t`, and `FROM (SELECT …) AS sub`, which has no name of
      // its own, registers only `sub`.
      if (alias) {
        scope.relations.set(alias, columns);
      }
    }
    return scope;
  }

  /**
   * Lookup of the CTEs `node`'s WITH declares. A body is typed on its first
   * read, against `enclosing` plus {@link cteBodyScope}. Typing a body
   * recurses into the siblings it reads, which are all declared before it
   * (`ctes.ts` rejects the rest before any pass runs), so the recursion ends.
   */
  private cteLookup(
    node: SelectQueryNode,
    enclosing: readonly SelectScope[],
  ): SelectScope["cte"] {
    const bodies = new Map(
      (node.with?.expressions ?? []).map((cte) => [cteName(cte), cte]),
    );
    // `enclosing` may be the compiler's live scope stack; a body typed on a
    // later read must not see the scopes pushed since this SELECT's own.
    const outer = [...enclosing];
    const typed = new Map<string, RelationBindTypes>();
    const lookup = (name: string): RelationBindTypes | undefined => {
      const cte = bodies.get(name);
      if (!cte) return undefined;
      const known = typed.get(name);
      if (known) return known;
      const bodyScope = cteBodyScope({ cte: lookup });
      const columns = this.outputBindTypes(cte.expression, [
        ...outer,
        bodyScope,
      ]);
      typed.set(name, columns);
      return columns;
    };
    return lookup;
  }

  /** Written verbatim, so `"traces "` can't pass as a name other than `traces`. */
  protected override visitCommonTableExpressionName(
    node: CommonTableExpressionNameNode,
  ): void {
    assertPlainName("CTE", node.table.table.identifier.name, "Rename it.");
    super.visitCommonTableExpressionName(node);
  }

  /**
   * A CTE body does not see the declaring SELECT's FROM relations. A body
   * that is not a select writes `with x as <expr>`, a WITH alias: `FROM x`
   * then reads the physical table `x`, which the tenancy pass took for the CTE.
   */
  protected override visitCommonTableExpression(
    node: CommonTableExpressionNode,
  ): void {
    if (!SelectQueryNode.is(node.expression)) {
      throw new UnscopedRelationError(
        `CTE "${cteName(node)}" has a body that is not a select query: ClickHouse reads it as a WITH alias, so FROM "${cteName(node)}" would read a table of that name. Write the body as a select.`,
      );
    }
    const declaring = this.selectScopes.pop();
    if (!declaring) {
      super.visitCommonTableExpression(node);
      return;
    }
    this.selectScopes.push(cteBodyScope(declaring));
    try {
      super.visitCommonTableExpression(node);
    } finally {
      this.selectScopes.pop();
      this.selectScopes.push(declaring);
    }
  }

  /** A UNION / INTERSECT / EXCEPT operand that is not a select names a relation the passes never scoped. */
  protected override visitSetOperation(node: SetOperationNode): void {
    if (!SelectQueryNode.is(node.expression)) {
      throw new UnscopedRelationError(
        `A ${node.operator} operand is not a select query, so the compiler passes cannot scope what it reads. Write the operand as a select.`,
      );
    }
    super.visitSetOperation(node);
  }

  /**
   * Bind types of the columns a CTE body or FROM subquery outputs. A selected
   * column keeps the type it has in its source relation, under its alias if it
   * has one, also through a type-preserving aggregate such as `max(col)`.
   * Other computed columns bind by value. A body that is not a select, or
   * whose `*` expands an opaque relation, is opaque.
   */
  private outputBindTypes(
    node: OperationNode,
    enclosing: readonly SelectScope[],
  ): RelationBindTypes {
    if (!SelectQueryNode.is(node)) {
      return new OpaqueRelation(
        "It reads a relation that is neither a table nor a SELECT, so its columns are unknown.",
      );
    }
    const scope = this.selectScopeOf(node, enclosing);
    const scopes = [...enclosing, scope];
    let columns = lookupTable<BindType | null>([]);
    for (const { selection } of node.selections ?? []) {
      const star = starSelection(selection);
      if (star) {
        const expanded = starBindTypes(star.qualifier, scope.relations);
        if (expanded instanceof OpaqueRelation) return expanded;
        columns = withMissingColumns(columns, expanded);
        continue;
      }
      const aliased = AliasNode.is(selection) ? selection : undefined;
      const ref = columnReference(
        typePreservedOperand(aliased ? aliased.node : selection),
      );
      const name =
        aliased && IdentifierNode.is(aliased.alias)
          ? aliased.alias.name
          : ref?.column;
      const bindType =
        ref && this.columnBindType(ref.column, ref.qualifier, scopes);
      if (!name) continue;
      columns[name] = bindType ?? null;
    }
    return columns;
  }

  /**
   * Bind type of `column` in `scopes` (innermost last), or undefined to bind
   * by value. An unqualified name that is an output alias of the innermost
   * select takes the type of the column it names, through a type-preserving
   * aggregate and through other aliases (`count() AS value, value AS v2`); a
   * computed or ARRAY JOIN alias binds by value. An alias read inside its own
   * expression reads the relations: `max(start_time) AS start_time`. An
   * enclosing lambda's parameter, or a tuple element of it, binds by value:
   * the parameter shadows any column or alias of the same name.
   */
  private columnBindType(
    column: string,
    qualifier: string | undefined,
    scopes: readonly SelectScope[] = this.selectScopes,
    resolving: ReadonlySet<string> = new Set(),
  ): BindType | undefined {
    if (this.lambdaParams.includes(qualifier ?? column)) return undefined;
    if (qualifier) return qualifiedBindType(column, qualifier, scopes);
    const scope = scopes.at(-1);
    const aliased =
      resolving.has(column) || scope?.compilingAlias === column
        ? undefined
        : scope?.aliases.get(column);
    if (aliased === undefined) return unqualifiedBindType(column, scope);
    if (aliased === null) return undefined;
    const ref = columnReference(typePreservedOperand(aliased));
    if (!ref) return undefined;
    return this.columnBindType(
      ref.column,
      ref.qualifier,
      scopes,
      new Set(resolving).add(column),
    );
  }

  /** Bind type of a comparison operand that is a column, or undefined. */
  private bindTypeOfColumnOperand(
    node: OperationNode,
  ): OperandBindType | undefined {
    const ref = columnReference(node);
    if (ref) return this.columnBindType(ref.column, ref.qualifier);
    // `refTuple("e.trace_id", "e.span_id")`: one bind type per position.
    if (TupleNode.is(node)) {
      const tuple = node.values.map((value) =>
        this.bindTypeOfColumnOperand(value),
      );
      return tuple.some((bindType) => bindType !== undefined)
        ? { tuple }
        : undefined;
    }
    // Single-argument date wrappers (`toDate(timestamp)`) keep the inner
    // column's bind type. Extra arguments such as a timezone are not column
    // values.
    if (
      FunctionNode.is(node) &&
      DATE_WRAPPER_FNS.has(node.func) &&
      node.arguments.length === 1
    ) {
      return this.bindTypeOfColumnOperand(node.arguments[0]);
    }
    return undefined;
  }

  /**
   * Wholesale copy of Kysely's `DefaultQueryCompiler.visitSelectQuery` (kept in
   * sync with the pinned 0.29.9) with three ClickHouse-only insertions:
   *   - the ARRAY JOIN block, emitted after JOINs and before WHERE (line ~193)
   *   - the WITH FILL block, emitted right after ORDER BY
   *   - the LIMIT BY block, emitted before LIMIT (line ~225)
   * All read extra fields off {@link ClickHouseSelectQueryNode}. Every other
   * clause mirrors the parent verbatim. We override the whole method rather
   * than call `super` because the parent emits clauses in a fixed order and
   * offers no hook to inject a clause between JOIN and WHERE.
   */
  private visitSelectQueryBody(node: SelectQueryNode): void {
    // `(select …)` when nested, unless the parent already brackets or owns it.
    const wrapInParens =
      this.parentNode !== undefined &&
      !ParensNode.is(this.parentNode) &&
      !InsertQueryNode.is(this.parentNode) &&
      !CreateTableNode.is(this.parentNode) &&
      !CreateViewNode.is(this.parentNode) &&
      !SetOperationNode.is(this.parentNode);

    if (this.parentNode === undefined && node.explain) {
      this.visitNode(node.explain);
      this.append(" ");
    }

    if (wrapInParens) {
      this.append("(");
    }

    if (node.with) {
      this.visitNode(node.with);
      this.append(" ");
    }

    this.append("select");

    if (node.distinctOn) {
      this.append(" ");
      this.compileDistinctOn(node.distinctOn);
    }

    if (node.frontModifiers?.length) {
      this.append(" ");
      this.compileList(node.frontModifiers, " ");
    }

    if (node.top) {
      this.append(" ");
      this.visitNode(node.top);
    }

    if (node.selections) {
      this.append(" ");
      this.compileList(node.selections);
    }

    if (node.from) {
      this.append(" ");
      this.visitNode(node.from);
    }

    if (node.joins) {
      this.append(" ");
      this.compileList(node.joins, " ");
    }

    const chNode = node as ClickHouseSelectQueryNode;
    if (chNode.arrayJoins?.length) {
      for (const arrayJoin of chNode.arrayJoins) {
        this.append(" ");
        this.visitArrayJoin(arrayJoin);
      }
    }

    if (node.where) {
      this.append(" ");
      this.visitNode(node.where);
    }

    if (node.groupBy) {
      this.append(" ");
      this.visitNode(node.groupBy);
    }

    if (node.having) {
      this.append(" ");
      this.visitNode(node.having);
    }

    if (node.setOperations) {
      this.append(" ");
      this.compileList(node.setOperations, " ");
    }

    if (node.orderBy) {
      this.append(" ");
      this.visitNode(node.orderBy);
    }

    if (chNode.withFill) {
      if (!node.orderBy) {
        throw new QueryCompileError(
          "WITH FILL fills the last ORDER BY item; add an orderBy before withFill().",
        );
      }
      this.append(" ");
      this.visitWithFill(chNode.withFill);
    }

    if (chNode.limitBy) {
      this.append(" ");
      this.visitLimitBy(chNode.limitBy);
    }

    if (node.limit) {
      this.append(" ");
      this.visitNode(node.limit);
    }

    if (node.offset) {
      this.append(" ");
      this.visitNode(node.offset);
    }

    if (node.fetch) {
      this.append(" ");
      this.visitNode(node.fetch);
    }

    if (node.endModifiers?.length) {
      this.append(" ");
      this.compileList(this.sortSelectModifiers(node.endModifiers), " ");
    }

    if (wrapInParens) {
      this.append(")");
    }
  }

  private visitArrayJoin(node: ArrayJoinNode): void {
    this.append(ARRAY_JOIN_SQL[node.variant]);
    this.append(" ");
    const scope = this.selectScopes.at(-1);
    node.items.forEach((item, index) => {
      if (index > 0) this.append(", ");
      // `array join tags as tags`: inside its own expression, `tags` reads
      // the relations, as for a select alias.
      if (scope) scope.compilingAlias = item.alias.name;
      try {
        this.visitNode(item.expression);
      } finally {
        if (scope) scope.compilingAlias = undefined;
      }
      this.append(" as ");
      this.visitNode(item.alias);
    });
  }

  private visitWithFill(node: WithFillNode): void {
    this.append("with fill from ");
    this.visitNode(node.from);
    this.append(" to ");
    this.visitNode(node.to);
    this.append(" step ");
    this.visitNode(node.step);
  }

  private visitLimitBy(node: LimitByNode): void {
    this.append("limit ");
    this.visitNode(node.count);
    this.append(" by ");
    this.compileList(node.columns);
  }

  private bindValue(value: unknown, type?: OperandBindType): string {
    // `type` is the caller-known ClickHouse type; when omitted we infer the
    // widest canonical type from the JS value (Int64 / Float64 / String /
    // DateTime64(3)). Inference only types the bind *placeholder* — ClickHouse
    // still coerces it to the compared column's type — so the widening cases we
    // emit are safe. Pass `type` explicitly where exact width or precision
    // matters (e.g. a Decimal column, where inferred Float64 could round).
    // Throws `QueryCompileError` for a `Date` a `DateTime` bind can't hold
    // (`assertDateTimeSeconds`).
    assertNoNestedTypedParam(value);
    const inferred = resolveBindType(value, type);
    const key = `${inferred}:${canonicalParamValue(value)}`;
    const existing = this.intern.get(key);
    if (existing) {
      return `{${existing}:${inferred}}`;
    }
    this.addParameter(value);
    const name = `${this.paramPrefix}${this.intern.size + 1}`;
    this.intern.set(key, name);
    this.namedParameters[name] = serializeParamValue(value, inferred);
    return `{${name}:${inferred}}`;
  }
}

/**
 * Parameter names of an `x -> body` or `(k, v) -> body` lambda, or undefined
 * for any other operation.
 */
function lambdaParams(node: BinaryOperationNode): string[] | undefined {
  if (!OperatorNode.is(node.operator) || node.operator.operator !== "->") {
    return undefined;
  }
  const params = TupleNode.is(node.leftOperand)
    ? node.leftOperand.values
    : [node.leftOperand];
  return params.every(ColumnNode.is)
    ? params.map((param) => param.column.name)
    : undefined;
}

/**
 * The scope a CTE body sees in place of its declaring SELECT: the sibling
 * CTEs, but not the declaring SELECT's FROM relations. A body reads only
 * earlier siblings (`ctes.ts`), so typing a body never reaches itself.
 */
function cteBodyScope(scope: Pick<SelectScope, "cte">): SelectScope {
  return {
    cte: scope.cte,
    relations: new Map(),
    aliases: new Map(),
    relationCount: 0,
  };
}

/**
 * `name` quoted by {@link backtickQuoted}. Throws on an empty name or a NUL
 * byte, which ClickHouse cannot take as a column name.
 */
function quotedOutputAlias(name: string): string {
  if (name.length === 0 || name.includes("\0")) {
    throw new QueryCompileError(
      "An output alias must be non-empty and hold no NUL byte.",
    );
  }
  return backtickQuoted(name);
}

/** `all` in any case: ClickHouse's ALL keyword where a key may stand. */
function isAllKeyword(name: string): boolean {
  return name.toLowerCase() === "all";
}

function assertPlainName(kind: string, name: string, fix: string): void {
  if (!PLAIN_IDENTIFIER.test(name)) {
    throw new QueryCompileError(
      `${kind} name "${name}" is not a plain identifier ([A-Za-z_][A-Za-z0-9_]*); the compiler writes it verbatim into the SQL. ${fix}`,
    );
  }
}

function assertNotMixedValueList(node: ValueListNode): void {
  const hasLiteral = node.values.some(isImmediateValue);
  const hasBound = node.values.some((v) => ValueNode.is(v) && !v.immediate);
  if (hasLiteral && hasBound) {
    throw new QueryCompileError(
      "An IN list mixes literal(...) items with bound values. Wrap every item in literal(...) or none.",
    );
  }
}

/**
 * A {@link TypedParam} binds with its own type only as a whole value. Nested
 * at any depth, as an element of an array bind
 * (`name in [typedValue("a", "LowCardinality(String)")]` → `{p:Array(String)}`),
 * a tuple element, or a Map key or value, its type would be dropped and the
 * wrapper object sent as the value.
 *
 * Kysely compiles an expression, such as the one `typedValue(...)` returns,
 * only as a whole value or an IN-list element. Inside a Map, an `eb.val([...])`
 * array or another typedValue it stays an object, so it is rejected too.
 */
function assertNoNestedTypedParam(value: unknown): void {
  const root = value instanceof TypedParam ? value.value : value;
  if (containsTypedParamOrExpression(root)) {
    throw new QueryCompileError(
      "A typedValue(...) inside an IN list or tuple, or a typedValue(...) or other expression anywhere inside another bound value, loses its type. Pass plain values (they bind with the compared column's type), or one typedValue over the whole value.",
    );
  }
}

function containsTypedParamOrExpression(value: unknown): boolean {
  if (value instanceof TypedParam || isOperationNodeSource(value)) return true;
  if (value instanceof TupleParam) {
    return value.values.some(containsTypedParamOrExpression);
  }
  if (Array.isArray(value)) return value.some(containsTypedParamOrExpression);
  if (value instanceof Map) {
    return [...value].some(
      ([k, v]) =>
        containsTypedParamOrExpression(k) || containsTypedParamOrExpression(v),
    );
  }
  if (value instanceof Date || value === null || typeof value !== "object") {
    return false;
  }
  return Object.values(value).some(containsTypedParamOrExpression);
}

function isImmediateValue(node: OperationNode): boolean {
  return ValueNode.is(node) && node.immediate === true;
}

/**
 * Bind type of `qualifier.column`, from the innermost select that declares
 * `qualifier`. A qualifier that is an alias of that select (`x.1` over
 * `ARRAY JOIN … AS x`) reads a tuple element, which binds by value. Unknown
 * when no select declares it or its relation is opaque.
 */
function qualifiedBindType(
  column: string,
  qualifier: string,
  scopes: readonly SelectScope[],
): BindType | undefined {
  for (const scope of [...scopes].reverse()) {
    const relation = scope.relations.get(qualifier);
    if (relation === undefined) {
      if (scope.aliases.has(qualifier)) return undefined;
      continue;
    }
    if (relation instanceof OpaqueRelation) {
      return {
        reason: `Cannot type the value compared to ${qualifier}.${column}: ${relation.reason}`,
      };
    }
    return relation[column] ?? undefined;
  }
  return {
    reason: `Cannot type the value compared to ${qualifier}.${column}: "${qualifier}" names no relation in scope, so it is read as a column, whose subcolumns and tuple elements the registry does not type. Bind the value with typedValue(...).`,
  };
}

/**
 * Bind type of an unqualified `column` in `scope`: its type in the relation
 * that has it, or undefined when none has it or it is computed. Unknown when
 * an opaque relation could provide it. A scope with several relations has
 * the type of the left-most one that has it, as ClickHouse reads; the
 * compiler rejects that column when it visits it ({@link
 * ClickHouseQueryCompiler.visitColumn}).
 */
function unqualifiedBindType(
  column: string,
  scope: SelectScope | undefined,
): BindType | undefined {
  const relations = [...new Set(scope?.relations.values() ?? [])];
  const opaque = relations.find(
    (columns): columns is OpaqueRelation => columns instanceof OpaqueRelation,
  );
  if (opaque) {
    return {
      reason: `Cannot type the value compared to ${column}: it may come from a relation whose columns are unknown. ${opaque.reason} Qualify the column with the alias of a registered relation.`,
    };
  }
  const known = relations.filter(
    (columns): columns is ColumnBindTypes =>
      !(columns instanceof OpaqueRelation),
  );
  const candidates = [
    ...new Set(
      known.flatMap((columns) =>
        columns[column] === undefined ? [] : [columns[column]],
      ),
    ),
  ];
  // A CTE column read from an opaque relation keeps its unknown type.
  const unknown = candidates.find(
    (bindType): bindType is UnknownBindType =>
      bindType !== null && typeof bindType !== "string",
  );
  return unknown ?? candidates[0] ?? undefined;
}

/**
 * The ClickHouse type `value` binds as against an operand of bind type
 * `type`: a {@link TypedParam}'s own type, else inferred from the value where
 * `type` names none, per element for a tuple. Throws where an unknown type
 * would decide it.
 */
function resolveBindType(
  value: unknown,
  type: OperandBindType | undefined,
): string {
  if (value instanceof TypedParam) return value.type;
  if (type === undefined) return inferClickHouseType(value);
  if (typeof type === "string") return type;
  if (!isTupleBindType(type)) throw new QueryCompileError(type.reason);
  // `(a, b) in {p:Array(Tuple(…))}`: the list takes the tuple's type, from
  // its columns alone when the list is empty and every column is typed.
  if (Array.isArray(value)) {
    const { tuple } = type;
    if (value.length === 0 && tuple.every((t) => typeof t === "string")) {
      return `Array(Tuple(${tuple.join(", ")}))`;
    }
    return `Array(${resolveBindType(value[0], type)})`;
  }
  if (
    value instanceof TupleParam &&
    value.values.length === type.tuple.length
  ) {
    const elements = value.values.map((element, index) =>
      resolveBindType(element, type.tuple[index]),
    );
    return `Tuple(${elements.join(", ")})`;
  }
  // Any other value binds by inference, unless an element type is unknown.
  assertTyped(type);
  return inferClickHouseType(value);
}

/** Throws the reason of the first unknown type in `type`, a tuple's included. */
function assertTyped(type: OperandBindType | undefined): void {
  if (type === undefined || typeof type === "string") return;
  if (!isTupleBindType(type)) throw new QueryCompileError(type.reason);
  type.tuple.forEach(assertTyped);
}

/**
 * Qualifier of a `*` (undefined) or `t.*` selection, or undefined when the
 * selection is no star. `selectAll` parses to a SelectAllNode; `sql.ref("t.*")`
 * and `dynamic.ref("t.*")` to a reference to a column named `*`.
 */
function starSelection(
  selection: OperationNode,
): { qualifier: string | undefined } | undefined {
  if (SelectAllNode.is(selection)) return { qualifier: undefined };
  if (ReferenceNode.is(selection) && SelectAllNode.is(selection.column)) {
    return { qualifier: selection.table?.table.identifier.name };
  }
  const ref = columnReference(selection);
  return ref?.column === "*" ? { qualifier: ref.qualifier } : undefined;
}

/**
 * Columns a `t.*` (every column of `t`) or `*` (every column of every
 * FROM/JOIN relation) selection outputs. Opaque when a relation it expands is
 * opaque or `t` is undeclared.
 */
function starBindTypes(
  qualifier: string | undefined,
  relations: ReadonlyMap<string, RelationBindTypes>,
): RelationBindTypes {
  if (qualifier) {
    return (
      relations.get(qualifier) ??
      new OpaqueRelation(
        `It selects ${qualifier}.* but no relation in that select is named "${qualifier}".`,
      )
    );
  }
  let columns: Record<string, BindType | null> = {};
  for (const relation of relations.values()) {
    if (relation instanceof OpaqueRelation) return relation;
    columns = withMissingColumns(columns, relation);
  }
  return columns;
}

/**
 * `columns` plus the columns of `relation` it lacks. A star over a join keeps
 * the leftmost relation's column under a shared name; ClickHouse renames the
 * later one (`o.start_time`).
 */
function withMissingColumns(
  columns: ColumnBindTypes,
  relation: ColumnBindTypes,
): Record<string, BindType | null> {
  return lookupTable([...Object.entries(relation), ...Object.entries(columns)]);
}

function isTupleBindType(
  type: OperandBindType | undefined,
): type is TupleBindType {
  return typeof type === "object" && "tuple" in type;
}

/**
 * A relation whose columns the compiler can't see: a table outside the
 * registry, a relation that is neither a table nor a SELECT, or a subquery or
 * CTE that expands one with `*`. `reason` names the cause for the compile error.
 */
class OpaqueRelation {
  constructor(readonly reason: string) {}
}

/**
 * A compared column whose type the compiler can't determine. Binding a value
 * against it throws `reason`; a comparison that binds nothing still compiles.
 */
type UnknownBindType = { reason: string };

/** ClickHouse bind type of a column, or why the compiler can't name one. */
type BindType = string | UnknownBindType;

/**
 * Bind types of a column tuple, by position; undefined where the element is
 * not a typed column and its value binds by inference.
 */
type TupleBindType = { tuple: readonly (OperandBindType | undefined)[] };

/** Bind type of a compared operand: one column, or a tuple of them. */
type OperandBindType = BindType | TupleBindType;

/**
 * Bind type per column name of one relation; `null` for a computed output
 * column, which binds by value.
 */
type ColumnBindTypes = Readonly<Record<string, BindType | null>>;

/**
 * A relation's column bind types, or an {@link OpaqueRelation} when the
 * compiler can't see its columns.
 */
type RelationBindTypes = ColumnBindTypes | OpaqueRelation;
