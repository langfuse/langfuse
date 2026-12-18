/**
 * Name resolution for the query AST: what a column name means at one place
 * in a query, as ClickHouse resolves it.
 */
import {
  AggregateFunctionNode,
  BinaryOperationNode,
  ColumnNode,
  FunctionNode,
  OperatorNode,
  ReferenceNode,
  SelectAllNode,
  TupleNode,
  type OperationNode,
} from "kysely";
import { isRawReference } from "./nodes";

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
export function lambdaParams(node: BinaryOperationNode): string[] | undefined {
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
export function starSelection(
  selection: OperationNode,
): { qualifier: string | undefined } | undefined {
  if (SelectAllNode.is(selection)) return { qualifier: undefined };
  if (ReferenceNode.is(selection) && SelectAllNode.is(selection.column)) {
    return { qualifier: selection.table?.table.identifier.name };
  }
  const ref = columnReference(selection);
  return ref?.column === "*" ? { qualifier: ref.qualifier } : undefined;
}
