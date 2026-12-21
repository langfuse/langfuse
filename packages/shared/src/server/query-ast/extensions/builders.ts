/**
 * Shared node builders for the extension helpers; not re-exported from
 * `extensions.ts`.
 */
import {
  AggregateFunctionNode,
  BinaryOperationNode,
  ExpressionWrapper,
  FunctionNode,
  OperatorNode,
  ValueNode,
  type Expression,
  type OperationNode,
  type Operator,
} from "kysely";
import { ArrayIndexNode, asOperationNode } from "../nodes";
import { type ClickHouseDatabase } from "../schema";

export type OperationNodeSource =
  | OperationNode
  | { toOperationNode(): OperationNode };

export function toNode(source: OperationNodeSource): OperationNode {
  if (
    "toOperationNode" in source &&
    typeof source.toOperationNode === "function"
  ) {
    return source.toOperationNode();
  }
  return source as OperationNode;
}

/**
 * `map[key]`. A plain `string` key is bound as a query parameter.
 */
export function subscript<V>(
  container: Expression<Record<string, V>>,
  key: string | Expression<string>,
  metadataLookup: boolean,
): ChExpression<V> {
  return indexNode(
    container,
    typeof key === "string" ? ValueNode.create(key) : key,
    metadataLookup,
  );
}

/** `container[index]`, for a map key or an array position. */
export function indexNode<T>(
  container: OperationNodeSource,
  index: OperationNodeSource,
  metadataLookup = false,
): ChExpression<T> {
  return new ExpressionWrapper(
    asOperationNode(
      ArrayIndexNode.create(toNode(container), toNode(index), metadataLookup),
    ),
  );
}

/**
 * A helper's result. Its table scope is every table: Kysely doesn't check an
 * expression's scope where it is used (`ExpressionWrapper<DB, "e", T>` is
 * assignable to `ExpressionWrapper<DB, "t", T>`), so a narrower type would
 * catch nothing. Scope is checked where references are written, so shared
 * expressions take the calling query's `eb` (README, "Using it").
 */
export type ChExpression<T> = ExpressionWrapper<
  ClickHouseDatabase,
  keyof ClickHouseDatabase,
  T
>;

/** `left <operator> right`, e.g. `a > 0`, `x -> body`, `cols in {p}`. */
export function binaryOperation<T>(
  left: OperationNodeSource,
  operator: Operator,
  right: OperationNodeSource,
): ChExpression<T> {
  return new ExpressionWrapper(
    BinaryOperationNode.create(
      toNode(left),
      OperatorNode.create(operator),
      toNode(right),
    ),
  );
}

export function functionCall<T>(
  fn: string,
  args: ReadonlyArray<OperationNodeSource>,
): ChExpression<T> {
  return new ExpressionWrapper(FunctionNode.create(fn, args.map(toNode)));
}

export function aggregate<T>(
  fn: string,
  args: ReadonlyArray<OperationNodeSource>,
): ChExpression<T> {
  return new ExpressionWrapper(
    AggregateFunctionNode.create(fn, args.map(toNode)),
  );
}
