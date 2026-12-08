/**
 * Tuple construction, element access and tuple membership.
 */
import type { TupleParam } from "@clickhouse/client";
import {
  ColumnNode,
  ExpressionWrapper,
  IdentifierNode,
  ReferenceNode,
  TableNode,
  ValueNode,
  type Expression,
  type OperationNode,
  type SqlBool,
} from "kysely";
import { TupleSubcolumnNode, asOperationNode } from "../nodes";
import { QueryCompileError } from "../errors";
import { type ChExpression, binaryOperation, functionCall } from "./builders";

// Build a `table.column` reference straight from its parts. Prefer this
// whenever the caller already holds the table and column separately.
function qualifiedColumn(table: string, column: string): OperationNode {
  return ReferenceNode.create(
    ColumnNode.create(column),
    TableNode.create(table),
  );
}

/**
 * Named element `name` of a tuple-typed value: a lambda parameter
 * (`skill.skillName` in `arrayMap(skill -> …)`), or an `Array(Tuple(…))`
 * column (`e.skills_available.skillName`, the array of that element, as
 * {@link tupleArrayField} reads it). `tuple` must be a lambda parameter or a
 * qualified column reference.
 */
export function tupleElement<T>(
  tuple: Expression<unknown>,
  name: string,
): ChExpression<T> {
  const node = tuple.toOperationNode();
  if (ColumnNode.is(node)) {
    return new ExpressionWrapper(qualifiedColumn(node.column.name, name));
  }
  if (ReferenceNode.is(node)) {
    assertQualifiedColumn(node, "tupleElement");
    return new ExpressionWrapper(tupleSubcolumn(node, name));
  }
  throw new QueryCompileError(
    "tupleElement reads a lambda parameter or a qualified column reference.",
  );
}

/**
 * One named element of every tuple in an `Array(Tuple(…))` column, as an
 * array: `q.skills_available` and `skillName` → `q.skills_available.skillName`.
 * `column` must be a qualified column reference (`eb.ref("q.col")`); anything
 * else throws, since only a column has subcolumns.
 */
export function tupleArrayField<R, K extends keyof R & string>(
  column: Expression<R[]>,
  field: K,
): ChExpression<Array<R[K]>> {
  const node = column.toOperationNode();
  assertQualifiedColumn(node, "tupleArrayField");
  return new ExpressionWrapper(tupleSubcolumn(node, field));
}

/**
 * Element count of an array column, read from its `size0` subcolumn without
 * loading the elements (`arrayLength` reads them).
 *
 * - `q.embedding` → `q.embedding.size0`.
 * - `column` must be a qualified column reference (`eb.ref("q.col")`);
 *   anything else throws.
 * - A plain number compared to it binds by value (`{p:Int64}`): the registry
 *   has no type for it, though ClickHouse types it `UInt64`. Pass
 *   `typedValue(n, "UInt32")` to bind as the Topics reads bind embedding
 *   dimensions.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function arraySize(column: Expression<unknown[]>): ChExpression<number> {
  const node = column.toOperationNode();
  assertQualifiedColumn(node, "arraySize");
  return new ExpressionWrapper(tupleSubcolumn(node, "size0"));
}

/** `q.col.field` over the qualified column reference `q.col`. */
function tupleSubcolumn(column: ReferenceNode, field: string): OperationNode {
  return asOperationNode(
    TupleSubcolumnNode.create(column, IdentifierNode.create(field)),
  );
}

/** Throws unless `node` is `q.<column>` with a plain qualifier `q`. */
function assertQualifiedColumn(
  node: OperationNode,
  helper: string,
): asserts node is ReferenceNode & { column: ColumnNode; table: TableNode } {
  if (
    ReferenceNode.is(node) &&
    ColumnNode.is(node.column) &&
    node.table !== undefined &&
    node.table.table.schema === undefined
  ) {
    return;
  }
  throw new QueryCompileError(
    `${helper} reads a subcolumn of a qualified column: pass eb.ref("<alias>.<column>"), got ${describeReference(node)}.`,
  );
}

/** A reference as written (`col`, `q.col`, `s.q.*`); any other node by its kind. */
function describeReference(node: OperationNode): string {
  if (!ReferenceNode.is(node)) return node.kind;
  const table = node.table?.table;
  return [
    table?.schema?.name,
    table?.identifier.name,
    ColumnNode.is(node.column) ? node.column.column.name : "*",
  ]
    .filter((part) => part !== undefined)
    .join(".");
}

/** ClickHouse `tuple(a, b, …)`. */
export function tuple<T extends unknown[]>(
  ...values: { [K in keyof T]: Expression<T[K]> }
): ChExpression<T> {
  return functionCall("tuple", values);
}

/**
 * `(a, b, …) IN {p:Array(Tuple(…))}`: a column tuple against a list of
 * `TupleParam`s, bound as a single array parameter.
 */
export function tupleIn(
  columns: Expression<unknown>,
  tuples: ReadonlyArray<TupleParam>,
): ChExpression<SqlBool> {
  return binaryOperation(columns, "in", ValueNode.create(tuples));
}
