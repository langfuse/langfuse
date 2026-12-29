/**
 * Name resolution for the query AST: what a column name means at one place
 * in a query, as ClickHouse resolves it. The compiler folds a resolution to a
 * bind type; a pass can fold the same resolution to its own verdict.
 *
 * A place in a query is a {@link Frame} chain, innermost first, built from the
 * AST alone: the selects, lambdas and CTE bodies around the name. The frames
 * are:
 * - the root select: {@link selectFrame} with no parent;
 * - a select nested in another (a FROM/JOIN subquery, an `in (select …)`, a
 *   scalar subquery, a later set-operation branch): {@link nestedSelectFrame},
 *   for a walker that holds only the parent's frame. The resolver builds the
 *   same frames with {@link selectFrame} and {@link cteBodyFrame} where it
 *   already knows the role;
 * - a CTE body: {@link selectFrame} under the declaring select's
 *   {@link cteBodyFrame};
 * - an `x -> body` lambda: {@link lambdaFrame}.
 *
 * One call to {@link resolveColumn} takes one hop, to a lambda parameter, a
 * select-list or ARRAY JOIN alias, a registry table column, or a CTE's or
 * subquery's output column; the caller follows an alias or output to the next
 * name itself.
 *
 * It throws only for a FROM/JOIN table that is neither a registry table nor
 * a CTE in scope, which `ctes.ts` rejects before any pass runs.
 */
import {
  AggregateFunctionNode,
  AliasNode,
  BinaryOperationNode,
  ColumnNode,
  FunctionNode,
  OperatorNode,
  ReferenceNode,
  SelectAllNode,
  SelectQueryNode,
  TupleNode,
  type CommonTableExpressionNode,
  type OperationNode,
} from "kysely";
import { UnscopedRelationError } from "./errors";
import {
  isRawReference,
  type ArrayJoinNode,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import { cteName } from "./ctes";
import { isPlainAlias, selectRelations, type Relation } from "./relations";
import { TABLE_BIND_TYPES } from "./schema";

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

/** The operand whose type `node` keeps: the first argument of a type-preserving aggregate, else `node`. */
export function typePreservedOperand(node: OperationNode): OperationNode {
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
export function columnReference(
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
 * One select around a name: its WITH, FROM/JOIN relations, select-list
 * aliases and ARRAY JOIN aliases. `compilingAlias` names the alias whose own
 * expression is being read: there the name skips that alias and reads the
 * relations (`max(start_time) as start_time`).
 */
export type SelectFrame = {
  kind: "select";
  select: ClickHouseSelectQueryNode;
  parent: Frame | undefined;
  compilingAlias?: string;
};

/** The parameters of one `x -> body` lambda around a name. */
export type LambdaFrame = {
  kind: "lambda";
  params: readonly string[];
  parent: Frame | undefined;
};

/**
 * A CTE body's view of the select that declares it: the CTEs that select's
 * WITH declares, but none of its relations or aliases. Its parent is the
 * declaring select's parent.
 */
export type CteBodyFrame = {
  kind: "cteBody";
  declaring: SelectFrame;
  parent: Frame | undefined;
};

/** One link of a chain from a name outward to the root select. */
export type Frame = SelectFrame | LambdaFrame | CteBodyFrame;

/** The innermost non-lambda frame around a name: the select it is read in, or a CTE body's view of its declaring select. */
export type Scope = SelectFrame | CteBodyFrame;

/**
 * The frame of `select` read under `parent`: its WITH, relations and aliases,
 * then `parent`'s names. For a select nested in another, use
 * {@link nestedSelectFrame}, which picks the parent ClickHouse resolves in.
 */
export function selectFrame(
  select: SelectQueryNode,
  parent: Frame | undefined,
): SelectFrame {
  return { kind: "select", select, parent };
}

/** The frame of an `x -> body` / `(x, y) -> body` lambda, or undefined for any other operation. */
export function lambdaFrame(
  node: BinaryOperationNode,
  parent: Frame | undefined,
): LambdaFrame | undefined {
  const params = lambdaParams(node);
  return params && { kind: "lambda", params, parent };
}

/**
 * The WITH-only view of `declaring`: a frame that sees the CTEs its WITH
 * declares, then `declaring`'s parent. A CTE body and a FROM/JOIN subquery
 * open under it.
 */
export function cteBodyFrame(declaring: SelectFrame): CteBodyFrame {
  return { kind: "cteBody", declaring, parent: declaring.parent };
}

/**
 * The frame of a select nested in `parent`:
 * - a FROM/JOIN subquery of `parent`'s select opens under its
 *   {@link cteBodyFrame}: it sees that select's CTEs but not its relations or
 *   aliases, as ClickHouse has no lateral join;
 * - a later set-operation branch opens under the first branch's
 *   {@link cteBodyFrame} too, because the first branch's WITH covers the whole
 *   set operation;
 * - any other nested select opens under `parent` itself.
 *
 * Not for a CTE body: use `selectFrame(body, cteBodyFrame(declaring))`.
 */
export function nestedSelectFrame(
  select: SelectQueryNode,
  parent: Frame | undefined,
): SelectFrame {
  const withOnly =
    parent?.kind === "select" &&
    (selectRelations(parent.select).some(({ source }) => source === select) ||
      setOperands(parent.select).includes(select));
  return selectFrame(select, withOnly ? cteBodyFrame(parent) : parent);
}

/**
 * A column of one FROM/JOIN relation, as one select reads it:
 * - `tableColumn`: a registry table's column (`TABLE_BIND_TYPES`);
 * - `output`: a CTE's or subquery's output column, one entry per set-operation
 *   branch in emission order. The first branch finds it by name, every later
 *   one by its position in the first;
 * - `opaque`: the relation's columns can't be read: neither a table nor a
 *   select, or a select whose first branch has a `*` over such a relation;
 * - `missing`: the relation has no column of that name.
 */
type RelationColumn =
  | { kind: "tableColumn"; relation: Relation; table: string; column: string }
  | { kind: "output"; relation: Relation; branches: readonly OutputColumn[] }
  | { kind: "opaque"; reason: string }
  | { kind: "missing" };

/**
 * One branch's output column: the select-list item, to resolve in `frame`
 * (the branch's own select), or, through a `*` or `t.*` of the first branch,
 * the column of the relation it expands to. A later branch is `opaque` when
 * a star there, or before the column in the first branch, hides its position.
 */
export type OutputColumn =
  | { kind: "item"; expression: OperationNode; frame: SelectFrame }
  | RelationColumn;

/** A column whose relation's columns can't be read, with the reason. */
type OpaqueColumn = Extract<RelationColumn, { kind: "opaque" }>;

/**
 * An alias of one select: a select-list `… as name` (its AliasNode) or an
 * ARRAY JOIN `… as name` (its item). `node` identifies the alias on the
 * resolution stack; `expression` is what the alias stands for.
 */
type AliasHit =
  | { kind: "alias"; node: AliasNode; expression: OperationNode }
  | {
      kind: "arrayJoinAlias";
      node: ArrayJoinNode["items"][number];
      expression: OperationNode;
    };

/**
 * What a column name means where it is read:
 * - `lambdaParam`: a parameter of a lambda inside the first select frame that
 *   would resolve it otherwise;
 * - `alias` / `arrayJoinAlias`: an alias of the select `scope`. ClickHouse
 *   expands it where it is used, so its expression resolves in `useSite`, the
 *   frame the name was read in, lambdas included;
 * - a {@link RelationColumn} of a FROM/JOIN relation of `scope`;
 * - `unresolved`: no frame has the name.
 */
export type Resolution =
  | { kind: "lambdaParam"; frame: LambdaFrame }
  | (AliasHit & { scope: SelectFrame; useSite: Frame })
  | (RelationColumn & { scope: SelectFrame })
  | { kind: "unresolved" };

const UNRESOLVED: Resolution = { kind: "unresolved" };
const MISSING: RelationColumn = { kind: "missing" };
const NOT_A_SELECT: OpaqueColumn = {
  kind: "opaque",
  reason:
    "It reads a relation that is neither a table nor a SELECT, so its columns are unknown.",
};
const HIDDEN_POSITION: OpaqueColumn = {
  kind: "opaque",
  reason:
    "A * or t.* in a set-operation branch, or before the column in the first branch, hides the column's position.",
};

/**
 * One hop of resolving `qualifier.column`, or `column` when unqualified, read
 * in `frame`. Frames are searched innermost first, and in each:
 * - a lambda: its parameter named like the name (or the qualifier of `x.1`);
 * - a select, unqualified: its select-list or ARRAY JOIN alias not on
 *   `resolving` (none for `compilingAlias`), then the left-most relation with
 *   the column; a relation
 *   whose columns are opaque stops the search, as it might have it;
 * - a select, qualified: the relation of that name, else an alias of that
 *   name (unless it is `compilingAlias`), whose tuple element or subcolumn
 *   the name reads.
 *
 * @param resolving aliases (their AliasNode or ARRAY JOIN item) the caller is
 *   expanding, so `select a as b, b as a` reads the relation's `a` instead of
 *   looping.
 */
export function resolveColumn(
  column: string,
  qualifier: string | undefined,
  frame: Frame | undefined,
  resolving: ReadonlySet<object> = new Set(),
): Resolution {
  if (!frame) return UNRESOLVED;
  for (let f: Frame | undefined = frame; f; f = f.parent) {
    if (f.kind === "lambda") {
      if (f.params.includes(qualifier ?? column)) {
        return { kind: "lambdaParam", frame: f };
      }
      continue;
    }
    if (f.kind === "cteBody") continue;
    const found = qualifier
      ? resolveQualified(f, qualifier, column, frame)
      : resolveUnqualified(f, column, frame, resolving);
    if (found) return found;
  }
  return UNRESOLVED;
}

function resolveQualified(
  scope: SelectFrame,
  qualifier: string,
  column: string,
  useSite: Frame,
): Resolution | undefined {
  const relation = findRelation(scope.select, qualifier);
  if (relation) return { ...relationColumn(relation, column, scope), scope };
  const alias =
    scope.compilingAlias === qualifier
      ? undefined
      : aliasNamed(scope.select, qualifier);
  return alias && { ...alias, scope, useSite };
}

function resolveUnqualified(
  scope: SelectFrame,
  column: string,
  useSite: Frame,
  resolving: ReadonlySet<object>,
): Resolution | undefined {
  const alias =
    scope.compilingAlias === column
      ? undefined
      : aliasNamed(scope.select, column, resolving);
  if (alias) return { ...alias, scope, useSite };
  for (const relation of selectRelations(scope.select)) {
    const found = relationColumn(relation, column, scope);
    if (found.kind !== "missing") return { ...found, scope };
  }
  return undefined;
}

/**
 * The alias `name` of `select`: its last select-list item `… as name`, else
 * its first ARRAY JOIN item `… as name`, skipping either when it is on
 * `resolving` (`select x as x … array join arr as x` reads the ARRAY JOIN
 * alias).
 */
function aliasNamed(
  select: ClickHouseSelectQueryNode,
  name: string,
  resolving: ReadonlySet<object> = new Set(),
): AliasHit | undefined {
  const item = (select.selections ?? [])
    .map(({ selection }) => selection)
    .findLast(
      (selection): selection is AliasNode =>
        isPlainAlias(selection) && selection.alias.name === name,
    );
  if (item && !resolving.has(item)) {
    return { kind: "alias", node: item, expression: item.node };
  }
  for (const arrayJoin of select.arrayJoins ?? []) {
    const joined = arrayJoin.items.find(({ alias }) => alias.name === name);
    if (joined && !resolving.has(joined)) {
      return {
        kind: "arrayJoinAlias",
        node: joined,
        expression: joined.expression,
      };
    }
  }
  return undefined;
}

/**
 * The FROM/JOIN relation of `select` a qualifier `name` reads: the last one
 * whose alias or table name is `name`, so `traces as t` answers to both `t`
 * and `traces`.
 */
function findRelation(
  select: SelectQueryNode,
  name: string,
): Relation | undefined {
  return selectRelations(select).findLast(
    ({ table, alias }) =>
      alias === name || table?.table.identifier.name === name,
  );
}

/** Column `column` of `relation`, a FROM/JOIN item of `scope`'s select. */
function relationColumn(
  relation: Relation,
  column: string,
  scope: SelectFrame,
): RelationColumn {
  const source = relationSource(relation, scope);
  if (source.kind === "table") {
    return TABLE_BIND_TYPES[source.table]?.[column] === undefined
      ? MISSING
      : { kind: "tableColumn", relation, table: source.table, column };
  }
  if (source.kind === "opaque") return source;
  return outputColumn(relation, source.frame, column);
}

/**
 * What `relation` reads: a registry table, a select (a CTE body or subquery)
 * in the frame its names resolve in, or an opaque source.
 */
type RelationSource =
  | { kind: "table"; table: string }
  | { kind: "select"; frame: SelectFrame }
  | OpaqueColumn;

/**
 * A table reference reads the innermost CTE of that name in scope, else the
 * registry table. A CTE body's names resolve under the declaring select's
 * {@link CteBodyFrame}, a subquery's under the holding select's.
 */
function relationSource(
  relation: Relation,
  scope: SelectFrame,
): RelationSource {
  if (relation.table) {
    const name = relation.table.table.identifier.name;
    const cte = cteInScope(name, scope);
    if (cte) {
      return SelectQueryNode.is(cte.node.expression)
        ? {
            kind: "select",
            frame: selectFrame(
              cte.node.expression,
              cteBodyFrame(cte.declaring),
            ),
          }
        : NOT_A_SELECT;
    }
    if (TABLE_BIND_TYPES[name]) return { kind: "table", table: name };
    throw new UnscopedRelationError(
      `"${name}" is not a registry table or a CTE in scope; compile through compileClickhouseQuery(), whose CteNamePlugin (ctes.ts) rejects it.`,
    );
  }
  if (SelectQueryNode.is(relation.source)) {
    return {
      kind: "select",
      frame: selectFrame(relation.source, cteBodyFrame(scope)),
    };
  }
  return NOT_A_SELECT;
}

/** The CTE `name` declared by the innermost select of `frame` whose WITH has one, with that select. */
function cteInScope(
  name: string,
  frame: Frame,
): { node: CommonTableExpressionNode; declaring: SelectFrame } | undefined {
  for (let f: Frame | undefined = frame; f; f = f.parent) {
    if (f.kind === "lambda") continue;
    const declaring = f.kind === "select" ? f : f.declaring;
    const node = declaring.select.with?.expressions.find(
      (cte) => cteName(cte) === name,
    );
    if (node) return { node, declaring };
  }
  return undefined;
}

/**
 * Output `column` of `frame`'s select read as a relation: the first branch by
 * name, the later set-operation branches by the position it has there. A
 * later branch opens under the first branch's {@link cteBodyFrame}, as the
 * first branch's WITH applies to the whole set operation.
 */
function outputColumn(
  relation: Relation,
  frame: SelectFrame,
  column: string,
): RelationColumn {
  const [, ...later] = setOperands(frame.select);
  const parent = cteBodyFrame(frame);
  const named = firstBranchColumn(frame, column);
  if (named.column.kind === "opaque" || named.column.kind === "missing") {
    return named.column;
  }
  const { position } = named;
  return {
    kind: "output",
    relation,
    branches: [
      named.column,
      ...later.map((operand) =>
        position === undefined
          ? HIDDEN_POSITION
          : positionalColumn(operand, parent, position),
      ),
    ],
  };
}

/**
 * `select` and its UNION / INTERSECT / EXCEPT operands, nested ones
 * flattened in emission order: the compiler writes `a union all (b union all
 * c)` without the parentheses, so ClickHouse reads three branches.
 */
function setOperands(
  select: SelectQueryNode,
): [SelectQueryNode, ...OperationNode[]] {
  return [
    select,
    ...(select.setOperations ?? []).flatMap(({ expression }) =>
      SelectQueryNode.is(expression) ? setOperands(expression) : [expression],
    ),
  ];
}

/**
 * Column `column` of one select's own select list: the last item named
 * `column`, else the first `*` or `t.*` whose relation has it (left-most
 * relation for `*` over a join). `position` is the item's index when no star
 * comes before it. A star over an opaque relation makes every column opaque.
 */
function firstBranchColumn(
  frame: SelectFrame,
  column: string,
): { column: OutputColumn; position?: number } {
  const opaque = starOpaqueReason(frame);
  if (opaque !== undefined)
    return { column: { kind: "opaque", reason: opaque } };
  const items = selectItems(frame.select);
  const index = items.findLastIndex(
    (item) => !starSelection(item) && outputName(item) === column,
  );
  if (index !== -1) {
    const starBefore = items
      .slice(0, index)
      .some((item) => starSelection(item));
    return {
      column: { kind: "item", expression: itemExpression(items[index]), frame },
      position: starBefore ? undefined : index,
    };
  }
  for (const item of items) {
    const star = starSelection(item);
    if (!star) continue;
    for (const relation of starRelations(frame.select, star.qualifier)) {
      const found = relationColumn(relation, column, frame);
      if (found.kind !== "missing") return { column: found };
    }
  }
  return { column: MISSING };
}

/** The item at `position` of a later set-operation branch, resolved in its own select. */
function positionalColumn(
  operand: OperationNode,
  parent: CteBodyFrame,
  position: number,
): OutputColumn {
  if (!SelectQueryNode.is(operand)) return NOT_A_SELECT;
  const items = selectItems(operand);
  if (items.slice(0, position + 1).some((item) => starSelection(item))) {
    return HIDDEN_POSITION;
  }
  const item = items.at(position);
  return item
    ? {
        kind: "item",
        expression: itemExpression(item),
        frame: selectFrame(operand, parent),
      }
    : MISSING;
}

/**
 * Why a `*` or `t.*` of `frame`'s select hides its columns, or undefined: the
 * star expands an opaque relation, or `t` names none of its relations.
 */
function starOpaqueReason(frame: SelectFrame): string | undefined {
  for (const item of selectItems(frame.select)) {
    const star = starSelection(item);
    if (!star) continue;
    if (
      star.qualifier !== undefined &&
      !findRelation(frame.select, star.qualifier)
    ) {
      return `It selects ${star.qualifier}.* but no relation in that select is named "${star.qualifier}".`;
    }
    for (const relation of starRelations(frame.select, star.qualifier)) {
      const source = relationSource(relation, frame);
      if (source.kind === "opaque") return source.reason;
      if (source.kind === "select") {
        const reason = starOpaqueReason(source.frame);
        if (reason !== undefined) return reason;
      }
    }
  }
  return undefined;
}

/** The relations a `t.*` (`qualifier` t) or `*` (every relation) expands. */
function starRelations(
  select: SelectQueryNode,
  qualifier: string | undefined,
): Relation[] {
  if (qualifier === undefined) return selectRelations(select);
  const relation = findRelation(select, qualifier);
  return relation ? [relation] : [];
}

function selectItems(select: SelectQueryNode): OperationNode[] {
  return (select.selections ?? []).map(({ selection }) => selection);
}

function itemExpression(item: OperationNode): OperationNode {
  return AliasNode.is(item) ? item.node : item;
}

/**
 * The name a select-list item outputs: its alias, else the column it reads,
 * also through a type-preserving aggregate (`max(e.x)` outputs `x`).
 */
function outputName(item: OperationNode): string | undefined {
  if (isPlainAlias(item)) return item.alias.name;
  return columnReference(typePreservedOperand(itemExpression(item)))?.column;
}

/** The innermost select or CTE body frame of `frame`, past its lambdas. */
export function innermostScope(frame: Frame | undefined): Scope | undefined {
  for (let f: Frame | undefined = frame; f; f = f.parent) {
    if (f.kind !== "lambda") return f;
  }
  return undefined;
}

/** FROM items plus JOINs of `scope`, subqueries and CTE reads included; none for a CTE body frame. */
export function relationCount(scope: Scope): number {
  return scope.kind === "select" ? selectRelations(scope.select).length : 0;
}

/**
 * Whether a relation of `scope` has a column `name`. An opaque relation
 * counts as lacking it, so a check built on this fails closed.
 */
export function relationHasColumn(scope: Scope, name: string): boolean {
  if (scope.kind !== "select") return false;
  return selectRelations(scope.select).some((relation) => {
    const found = relationColumn(relation, name, scope);
    return found.kind === "tableColumn" || found.kind === "output";
  });
}

/** Throws `UnscopedRelationError` for a FROM/JOIN table of `scope` that is neither a CTE in scope nor a registry table. */
export function assertRelationsResolve(scope: SelectFrame): void {
  for (const relation of selectRelations(scope.select)) {
    if (relation.table) relationSource(relation, scope);
  }
}
