import {
  AggregateFunctionNode,
  BinaryOperationNode,
  FunctionNode,
  OperatorNode,
  ParensNode,
  PrimitiveValueListNode,
  SelectQueryNode,
  TupleNode,
  ValueListNode,
  ValueNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError, UnscopedRelationError } from "./errors";
import { ALLOWED_FUNCTIONS } from "./functions";
import { ParametricAggregateNode, walkNodes } from "./nodes";

/**
 * Functions that read another relation or server state, denied even when the
 * allowlist in `functions.ts` names them. Names are compared without case
 * and underscores, so `query_id` matches `queryid`. Prefixes cover typed and
 * `OrNull`/`OrDefault` variants (`dictGetString`, `joinGetOrNull`).
 */
const DENIED_PREFIXES: readonly string[] = [
  "cluster",
  "current",
  "dict",
  "file",
  "getmacro",
  "getserver",
  "getsetting",
  "hdfs",
  "joinget",
  "merge",
  "mongodb",
  "mysql",
  "postgresql",
  "remote",
  "s3",
  "sleep",
  "sqlite",
];

// Exact names, lowercased: server state or table metadata with no shared prefix.
const DENIED_NAMES: ReadonlySet<string> = new Set([
  "catboostevaluate",
  "database",
  "fqdn",
  "getclienthttpheader",
  "hascolumnintable",
  "hostname",
  "initialqueryid",
  "queryid",
  "schema",
  "serveruuid",
  "shardcount",
  "shardnum",
  "uptime",
  "in",
  "notin", // codespell:ignore
  "globalin",
  "globalnotin",
  "nullin",
  "notnullin",
  "globalnullin",
  "globalnotnullin",
  "url",
  "urlcluster",
  "user",
  "version",
]);

function isDenied(name: string): boolean {
  const canonical = name.toLowerCase().replace(/_/g, "");
  return (
    DENIED_NAMES.has(canonical) ||
    DENIED_PREFIXES.some((prefix) => canonical.startsWith(prefix))
  );
}

// Fails at module load, so a denied name on the open allowlist breaks every
// test run instead of reaching a query.
for (const name of ALLOWED_FUNCTIONS) {
  if (isDenied(name)) {
    throw new Error(
      `Function "${name}" is on the allowlist but denied in functionGuard.ts`,
    );
  }
}

/** `in`, `not in`, `global in`, `global not in`, any case. */
export const IN_OPERATOR = /(^|\s)in$/i;

/**
 * Rejects every function outside {@link ALLOWED_FUNCTIONS}, and anything but
 * values or a subquery on the right of `in`: ClickHouse reads a name there as
 * a table, so `t.id in scores` reads all of `scores`, unscoped.
 */
export class FunctionAllowlistPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    assertAllowedCalls(args.node);
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/** The check of {@link FunctionAllowlistPlugin}, for a standalone expression. */
export function assertAllowedCalls(root: OperationNode): void {
  walkNodes(root, (node) => {
    const name = functionName(node);
    if (name !== undefined && isDenied(name)) {
      throw new QueryCompileError(
        `Function "${name}" reads a table or server state the tenancy pass cannot scope, and is denied in functionGuard.ts. Use a helper from extensions.ts instead.`,
      );
    }
    if (name !== undefined && !ALLOWED_FUNCTIONS.has(name)) {
      throw new QueryCompileError(
        `Function "${name}" is not on the allowlist in functions.ts: a ClickHouse function can read a table or server state the tenancy pass cannot scope. Use a helper from extensions.ts, or add the name there once you checked it reads no relation.`,
      );
    }
    if (
      BinaryOperationNode.is(node) &&
      OperatorNode.is(node.operator) &&
      IN_OPERATOR.test(node.operator.operator) &&
      !isInOperand(node.rightOperand)
    ) {
      throw new UnscopedRelationError(
        "Only values or a subquery may sit on the right of IN: ClickHouse reads a name there as a table, unscoped. Compare against a value list, a parameter, or a subquery.",
      );
    }
  });
}

/**
 * Values, a subquery, or lists and brackets of those: `[1, 2]`,
 * `(${typedValue(...)})`, `tuple(...)` values, `selectFrom(...)`.
 */
function isInOperand(node: OperationNode): boolean {
  if (
    ValueNode.is(node) ||
    PrimitiveValueListNode.is(node) ||
    SelectQueryNode.is(node)
  ) {
    return true;
  }
  if (ParensNode.is(node)) return isInOperand(node.node);
  if (ValueListNode.is(node) || TupleNode.is(node)) {
    return node.values.every(isInOperand);
  }
  return false;
}

function functionName(node: OperationNode): string | undefined {
  if (FunctionNode.is(node) || AggregateFunctionNode.is(node)) {
    return node.func;
  }
  const custom: { kind: string } = node;
  if (ParametricAggregateNode.is(custom)) return custom.func.name;
  return undefined;
}
