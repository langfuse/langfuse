import {
  AggregateFunctionNode,
  PrimitiveValueListNode,
  ReferenceNode,
  SelectAllNode,
  SelectionNode,
  ValueNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import { walkNodes } from "./nodes";

/**
 * Rejects every `*` with `QueryCompileError`, in any select and any slot:
 * - `selectAll()`, `selectAll("t")`;
 * - `sql.ref("t.*")`, `dynamic.ref("t.*")`;
 * - a `*` function argument (`uniq(*)`).
 *
 * A star hides its columns from Kysely's types (a star column named like a
 * sibling alias comes back as `t.col`, typed `never`) and from the passes,
 * which decide per column read. `columnsOf` in `extensions.ts` lists a
 * subquery's or CTE body's columns instead.
 *
 * Allowed: `count(*)` (`eb.fn.countAll()`), which reads no column.
 *
 * Runs first in `compilerPasses`, so no later pass sees a caller's star;
 * `applyCompilerPasses` checks again after the last pass, so the compiler
 * sees none either. Returns the query node unchanged.
 */
export class StarRejectionPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    assertNoStar(args.node);
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/** The check of {@link StarRejectionPlugin}, for a standalone expression. */
export function assertNoStar(root: OperationNode): void {
  walkNodes(root, (node) => {
    // A bound value is data: an object in it with a `kind` is no node.
    if (ValueNode.is(node) || PrimitiveValueListNode.is(node)) return false;
    if (AggregateFunctionNode.is(node) && isCountStar(node)) {
      // The `*` argument reads nothing; FILTER, OVER and ORDER BY still may.
      const clauses: AggregateFunctionNode = { ...node, aggregated: [] };
      assertNoStar(clauses);
      return false;
    }
    const star = starText(node);
    if (star !== undefined) {
      throw new QueryCompileError(
        `${star} is not allowed: a star hides the columns it reads from Kysely's types and from the compiler passes. List the columns, e.g. .select(columnsOf("t", subquery)) from extensions.ts for every column of a subquery or CTE body. count(*) is allowed.`,
      );
    }
  });
}

/**
 * `t.*` or `*` when `node` is a star, else undefined. `selectAll()` parses to
 * a SelectAllNode, `selectAll("t")` to a reference whose column is one, and
 * `sql.ref("t.*")` / `dynamic.ref("t.*")` / `sql.ref("*")` to a reference to
 * a column named `*`. A reference is seen before its column, so the qualifier
 * is kept.
 */
function starText(node: OperationNode): string | undefined {
  if (SelectAllNode.is(node)) return "*";
  if (!ReferenceNode.is(node)) return undefined;
  const isStar =
    SelectAllNode.is(node.column) || node.column.column.name === "*";
  if (!isStar) return undefined;
  const qualifier = node.table?.table.identifier.name;
  return qualifier === undefined ? "*" : `${qualifier}.*`;
}

/** `count(*)` with any `distinct`, `filter`, `over`, … clause. */
function isCountStar(node: AggregateFunctionNode): boolean {
  if (node.func !== "count" || node.aggregated.length !== 1) return false;
  const [arg] = node.aggregated;
  return SelectionNode.is(arg) && SelectAllNode.is(arg.selection);
}
