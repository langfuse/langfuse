// Custom Kysely nodes for ClickHouse-only syntax (ARRAY JOIN, LIMIT BY, FINAL,
// WITH FILL, parametric aggregates, typed params) and their tree helpers.

import {
  AndNode,
  FunctionNode,
  OrNode,
  ParensNode,
  RawNode,
  ReferenceNode,
  type IdentifierNode,
  type OperationNode,
  type SelectQueryNode,
} from "kysely";

import { QueryCompileError } from "./errors";

/**
 * ClickHouse `ARRAY JOIN` / `LEFT ARRAY JOIN` / `INNER ARRAY JOIN`.
 *
 * Not a Kysely `OperationNode` kind — Kysely's `kind` union is closed, so a
 * real custom kind would collapse to `never`. These nodes live as extra
 * fields on {@link ClickHouseSelectQueryNode}. Children (`expression`,
 * `alias`) are traced Kysely nodes, not raw SQL.
 */
export type ArrayJoinVariant = "default" | "left" | "inner";

type ArrayJoinItemNode = {
  readonly expression: OperationNode;
  readonly alias: IdentifierNode;
};

export type ArrayJoinNode = {
  readonly kind: "ArrayJoinNode";
  readonly variant: ArrayJoinVariant;
  readonly items: ReadonlyArray<ArrayJoinItemNode>;
};

export const ArrayJoinNode = {
  is(node: { kind: string }): node is ArrayJoinNode {
    return node.kind === "ArrayJoinNode";
  },
  create(
    items: ReadonlyArray<ArrayJoinItemNode>,
    variant: ArrayJoinVariant = "default",
  ): ArrayJoinNode {
    return Object.freeze({
      kind: "ArrayJoinNode",
      variant,
      items: Object.freeze([...items]),
    });
  },
};

/**
 * ClickHouse `LIMIT n BY col1, col2, ...`.
 *
 * Distinct from Kysely's `LimitNode` (`LIMIT n`). ClickHouse places LIMIT BY
 * after ORDER BY and before a plain LIMIT.
 */
export type LimitByNode = {
  readonly kind: "LimitByNode";
  readonly count: OperationNode;
  readonly columns: ReadonlyArray<OperationNode>;
};

export const LimitByNode = {
  is(node: { kind: string }): node is LimitByNode {
    return node.kind === "LimitByNode";
  },
  create(
    count: OperationNode,
    columns: ReadonlyArray<OperationNode>,
  ): LimitByNode {
    return Object.freeze({
      kind: "LimitByNode",
      count,
      columns: Object.freeze([...columns]),
    });
  },
};

/**
 * ClickHouse array subscript `arr[index]`. Children are traced nodes
 * (typically a `mapFromArrays(...)` FunctionNode and a bound key), not raw SQL.
 * A {@link CustomNode}.
 */
export type ArrayIndexNode = {
  readonly kind: "ArrayIndexNode";
  readonly array: OperationNode;
  readonly index: OperationNode;
  /**
   * A value of one key over one relation's `metadata_names`/`metadata_values`
   * (`metadata[key]`, or `values[indexOf(names, key)]`), so events routing
   * can keep a short metadata predicate on `events_core`.
   */
  readonly metadataLookup?: true;
};

/** The metadata comparison an index prefilter stands in front of. */
export type MetadataPrefilterTarget = {
  readonly operator: "=" | "matches" | "contains" | "starts with" | "ends with";
  readonly value: string;
};

/**
 * A `FunctionNode` that prefilters a metadata comparison on a skip index
 * (`hasAllTokens(values, …)`, `like(arrayStringConcat(values), …)`), marked
 * with that comparison. Kysely's transformer drops the marker;
 * `ClickHouseOperationNodeTransformer` keeps it.
 */
export type MetadataPrefilterNode = FunctionNode & {
  readonly metadataPrefilter: MetadataPrefilterTarget;
};

export const MetadataPrefilterNode = {
  is(node: OperationNode): node is MetadataPrefilterNode {
    return FunctionNode.is(node) && "metadataPrefilter" in node;
  },
  create(
    node: FunctionNode,
    target: MetadataPrefilterTarget,
  ): MetadataPrefilterNode {
    return Object.freeze({ ...node, metadataPrefilter: target });
  },
};

export const ArrayIndexNode = {
  is(node: { kind: string }): node is ArrayIndexNode {
    return node.kind === "ArrayIndexNode";
  },
  create(
    array: OperationNode,
    index: OperationNode,
    metadataLookup = false,
  ): ArrayIndexNode {
    return Object.freeze({
      kind: "ArrayIndexNode",
      array,
      index,
      ...(metadataLookup ? { metadataLookup: true as const } : {}),
    });
  },
};

/**
 * ClickHouse parametric aggregate `func(parameters)(args)`:
 * `quantile(0.95)(latency)`, `histogram(25)(toFloat64(latency))`. The
 * parameters are inlined constants, as ClickHouse requires. `func` is an
 * identifier, so the compiler checks it like any other name. A
 * {@link CustomNode}.
 */
export type ParametricAggregateNode = {
  readonly kind: "ParametricAggregateNode";
  readonly func: IdentifierNode;
  readonly parameters: ReadonlyArray<OperationNode>;
  readonly args: ReadonlyArray<OperationNode>;
};

export const ParametricAggregateNode = {
  is(node: { kind: string }): node is ParametricAggregateNode {
    return node.kind === "ParametricAggregateNode";
  },
  create(
    func: IdentifierNode,
    parameters: ReadonlyArray<OperationNode>,
    args: ReadonlyArray<OperationNode>,
  ): ParametricAggregateNode {
    return Object.freeze({
      kind: "ParametricAggregateNode",
      func,
      parameters: Object.freeze([...parameters]),
      args: Object.freeze([...args]),
    });
  },
};

/**
 * ClickHouse `WITH FILL FROM <from> TO <to> STEP <step>` after the last
 * ORDER BY item: rows for the missing values of that item between `from`
 * and `to`, `step` apart. An extra field of
 * {@link ClickHouseSelectQueryNode}, like LIMIT BY.
 */
export type WithFillNode = {
  readonly kind: "WithFillNode";
  readonly from: OperationNode;
  readonly to: OperationNode;
  readonly step: OperationNode;
};

export const WithFillNode = {
  create(
    from: OperationNode,
    to: OperationNode,
    step: OperationNode,
  ): WithFillNode {
    return Object.freeze({ kind: "WithFillNode", from, to, step });
  },
};

/**
 * One table's dedup statement on a select:
 * - `none` — `withoutDedup(...)`: read every row version, for `reason`;
 * - `final` — `dedup(..., "final")`: `dedup.ts` wraps each item of the
 *   table in a {@link FinalTableNode};
 * - `latest` — `dedup(..., "latest")`: `dedup.ts` wraps each item of the
 *   table in a subquery that keeps the latest version per key.
 */
export type DedupEntry =
  | { readonly table: string; readonly mode: "none"; readonly reason: string }
  | { readonly table: string; readonly mode: "final" | "latest" };

/**
 * The dedup statements of one select, in call order:
 * `[{ table: "scores", mode: "none", reason: "distinct values" }]`. An extra
 * field of {@link ClickHouseSelectQueryNode}; `dedupChoice.ts` checks it,
 * `dedup.ts` lowers and removes its `final` and `latest` entries, and the compiler emits
 * nothing for it.
 */
export type DedupNode = {
  readonly kind: "DedupNode";
  readonly entries: ReadonlyArray<DedupEntry>;
};

export const DedupNode = {
  create(entries: ReadonlyArray<DedupEntry>): DedupNode {
    return Object.freeze({
      kind: "DedupNode",
      entries: Object.freeze(
        entries.map((entry) => Object.freeze({ ...entry })),
      ),
    });
  },
};

/** A name ClickHouse reads without quotes, which the compiler writes as is. */
export const PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

// A type name with optional arguments: identifiers, integers, nested types
// and quoted time zones (`DateTime64(3, 'UTC')`). No `{`, `}` or `:`, so the
// type cannot close its `{p:<type>}` placeholder.
const PLACEHOLDER_TYPE =
  /^[A-Za-z][A-Za-z0-9_]*(\((?:[A-Za-z0-9_(), ]|'[A-Za-z0-9_/+-]*')*\))?$/;

/**
 * A type a `{p:<type>}` placeholder may bind as: a value type. `Identifier`
 * substitutes the bound string as a name, so `t.id in {p:Identifier}` bound
 * to `scores` reads the table.
 */
function isPlaceholderType(type: string): boolean {
  return PLACEHOLDER_TYPE.test(type) && !/identifier/i.test(type);
}

/**
 * Throws `QueryCompileError` unless `type` is a value type name with optional
 * arguments (`Variant(Array(Float64), Array(String))`), the check behind
 * `typedValue` and `cast` (extensions.ts). Syntax only: ClickHouse rejects an
 * unknown name such as `Flaot64` when it runs the query.
 */
export function assertValueType(type: string): void {
  if (!isPlaceholderType(type)) {
    throw new QueryCompileError(
      `Expected a ClickHouse value type name, got ${type}.`,
    );
  }
}

/** The payload of a `typedValue` bind (extensions.ts): value and placeholder type. */
export class TypedParam {
  constructor(
    readonly value: unknown,
    readonly type: string,
  ) {
    assertValueType(type);
  }
}

/**
 * ClickHouse tuple subcolumn `q.col.field`: one named element of every tuple
 * in the `Array(Tuple(…))` column `q.col`, as an array. Also the `size0`
 * subcolumn of an array column, its element count (`arraySize`).
 *
 * A {@link CustomNode}. Passes see `column` as an ordinary column reference,
 * so `q.col.field` counts as a read of `q.col`.
 */
export type TupleSubcolumnNode = {
  readonly kind: "TupleSubcolumnNode";
  readonly column: ReferenceNode;
  readonly field: IdentifierNode;
};

export const TupleSubcolumnNode = {
  is(node: { kind: string }): node is TupleSubcolumnNode {
    return node.kind === "TupleSubcolumnNode";
  },
  create(column: ReferenceNode, field: IdentifierNode): TupleSubcolumnNode {
    return Object.freeze({
      kind: "TupleSubcolumnNode",
      column,
      field,
    });
  },
};

/**
 * How a {@link GroupingSetsNode} spells its sets: `sets` lists each set,
 * `rollup` and `cube` are ClickHouse's shorthands over one key list
 * (`rollup(a, b)` groups by `(a, b)`, `(a)` and `()`; `cube(a, b)` also by
 * `(b)`).
 */
export type GroupingSetsForm = "sets" | "rollup" | "cube";

/**
 * ClickHouse `GROUPING SETS ((a, b), (a))`, `ROLLUP(a, b)` or `CUBE(a, b)`:
 * one GROUP BY per set, the rows of all of them in one result.
 * - `rollup` / `cube`: `sets` holds one non-empty key list; `create` throws otherwise.
 * - A {@link CustomNode} in the GroupByItem slot, emitted only as the one item of a GROUP BY.
 * - Passes see each key as an ordinary expression.
 */
export type GroupingSetsNode = {
  readonly kind: "GroupingSetsNode";
  readonly form: GroupingSetsForm;
  readonly sets: ReadonlyArray<ReadonlyArray<OperationNode>>;
};

export const GroupingSetsNode = {
  is(node: { kind: string }): node is GroupingSetsNode {
    return node.kind === "GroupingSetsNode";
  },
  create(
    form: GroupingSetsForm,
    sets: ReadonlyArray<ReadonlyArray<OperationNode>>,
  ): GroupingSetsNode {
    assertOneKeyList(form, sets);
    return Object.freeze({
      kind: "GroupingSetsNode",
      form,
      sets: Object.freeze(sets.map((set) => Object.freeze([...set]))),
    });
  },
};

/** `rollup` and `cube` take exactly one non-empty key list; `sets` takes any. */
function assertOneKeyList(
  form: GroupingSetsForm,
  sets: ReadonlyArray<ReadonlyArray<OperationNode>>,
): void {
  if (form === "sets") return;
  if (sets.length > 1) {
    throw new QueryCompileError(
      `${form} takes one key list, got ${sets.length}.`,
    );
  }
  if ((sets[0]?.length ?? 0) === 0) {
    throw new QueryCompileError(
      `${form} needs at least one key; use groupingSets([[]]) for the grand total only.`,
    );
  }
}

/**
 * Select query extended with ClickHouse-only clauses.
 * Extra fields are ignored by Kysely's default compiler/transformer; our
 * dialect compiler and {@link ClickHouseOperationNodeTransformer} are the
 * ones that read them. Tenancy is stamped by identity (WeakSet), not a
 * copyable property on this node.
 */
export type ClickHouseSelectQueryNode = SelectQueryNode & {
  readonly arrayJoins?: ReadonlyArray<ArrayJoinNode>;
  readonly limitBy?: LimitByNode;
  /** Set by `withFill(...)`: the fill of the last ORDER BY item. */
  readonly withFill?: WithFillNode;
  /** Set by `withoutDedup(...)` and `dedup(...)`. */
  readonly dedup?: DedupNode;
};

/** @internal */
export function isClickHouseSelectQueryNode(
  node: OperationNode,
): node is ClickHouseSelectQueryNode {
  return node.kind === "SelectQueryNode";
}

/**
 * ClickHouse `FROM <table> FINAL` / `JOIN <table> AS alias FINAL`.
 *
 * Wraps a table expression (bare `TableNode` or `AliasNode`) so the compiler
 * emits `final` after that expression. A {@link CustomNode}.
 */
export type FinalTableNode = {
  readonly kind: "FinalTableNode";
  readonly table: OperationNode;
};

export const FinalTableNode = {
  is(node: { kind: string }): node is FinalTableNode {
    return node.kind === "FinalTableNode";
  },
  create(table: OperationNode): FinalTableNode {
    return Object.freeze({
      kind: "FinalTableNode",
      table,
    });
  },
};

/**
 * The ClickHouse node kinds that stand in an `OperationNode` slot (an
 * expression, a FROM/JOIN item or a GROUP BY item). Kysely's
 * `OperationNodeKind` union is closed, so Kysely's transformer and compiler
 * cannot dispatch them; both of ours do, through {@link CUSTOM_NODE_OPS}.
 * ARRAY JOIN and LIMIT BY are not here: they are extra fields on
 * {@link ClickHouseSelectQueryNode}, never in a node slot.
 */
export type CustomNode =
  | ArrayIndexNode
  | FinalTableNode
  | GroupingSetsNode
  | ParametricAggregateNode
  | TupleSubcolumnNode;

type CustomNodeByKind = { [N in CustomNode as N["kind"]]: N };

type CustomNodeOps<N extends CustomNode> = {
  /** Rebuilds `node`, `child` applied to each child node. */
  transform(node: N, child: <C extends OperationNode>(node: C) => C): N;
  /** Emits `node`: `child` compiles a child node, `sql` appends text. */
  compile(
    node: N,
    child: (node: OperationNode) => void,
    sql: (text: string) => void,
  ): void;
};

/**
 * Transform and compile per custom kind. The mapped type makes a kind without
 * an entry a type error.
 */
const CUSTOM_NODE_OPS: {
  [K in keyof CustomNodeByKind]: CustomNodeOps<CustomNodeByKind[K]>;
} = {
  ArrayIndexNode: {
    transform: (node, child) =>
      ArrayIndexNode.create(
        child(node.array),
        child(node.index),
        node.metadataLookup,
      ),
    compile: (node, child, sql) => {
      child(node.array);
      sql("[");
      child(node.index);
      sql("]");
    },
  },
  FinalTableNode: {
    transform: (node, child) => FinalTableNode.create(child(node.table)),
    compile: (node, child, sql) => {
      child(node.table);
      sql(" final");
    },
  },
  GroupingSetsNode: {
    transform: (node, child) =>
      GroupingSetsNode.create(
        node.form,
        node.sets.map((set) => set.map(child)),
      ),
    // `grouping sets ((a, b), (a))`, or `rollup(a, b)` / `cube(a, b)` over
    // the one key list
    compile: (node, child, sql) => {
      const parenthesizeSets = node.form === "sets";
      sql(parenthesizeSets ? "grouping sets (" : `${node.form}(`);
      node.sets.forEach((set, setIndex) => {
        if (setIndex > 0) sql(", ");
        if (parenthesizeSets) sql("(");
        set.forEach((key, keyIndex) => {
          if (keyIndex > 0) sql(", ");
          child(key);
        });
        if (parenthesizeSets) sql(")");
      });
      sql(")");
    },
  },
  ParametricAggregateNode: {
    transform: (node, child) =>
      ParametricAggregateNode.create(
        child(node.func),
        node.parameters.map(child),
        node.args.map(child),
      ),
    compile: (node, child, sql) => {
      child(node.func);
      for (const list of [node.parameters, node.args]) {
        sql("(");
        list.forEach((item, index) => {
          if (index > 0) sql(", ");
          child(item);
        });
        sql(")");
      }
    },
  },
  TupleSubcolumnNode: {
    // `column` is transformed as the reference it is, so passes see its read.
    transform: (node, child) =>
      TupleSubcolumnNode.create(child(node.column), child(node.field)),
    compile: (node, child, sql) => {
      child(node.column);
      sql(".");
      child(node.field);
    },
  },
};

const CUSTOM_KINDS: ReadonlySet<string> = new Set(Object.keys(CUSTOM_NODE_OPS));

/** `node` as a {@link CustomNode}, or `undefined` for any other kind. */
export function asCustomNode(node: { kind: string }): CustomNode | undefined {
  return CUSTOM_KINDS.has(node.kind) ? (node as CustomNode) : undefined;
}

/**
 * `node` typed as the Kysely node slot it fills. The one cast for custom
 * kinds: theirs are outside Kysely's `OperationNodeKind` union.
 */
export function asOperationNode(node: CustomNode): OperationNode {
  return node as unknown as OperationNode;
}

export function transformCustomNode(
  node: CustomNode,
  child: <C extends OperationNode>(node: C) => C,
): CustomNode {
  return transformByKind(node.kind, node, child);
}

function transformByKind<K extends keyof CustomNodeByKind>(
  kind: K,
  node: CustomNodeByKind[K],
  child: <C extends OperationNode>(node: C) => C,
): CustomNodeByKind[K] {
  return CUSTOM_NODE_OPS[kind].transform(node, child);
}

export function compileCustomNode(
  node: CustomNode,
  child: (node: OperationNode) => void,
  sql: (text: string) => void,
): void {
  compileByKind(node.kind, node, child, sql);
}

function compileByKind<K extends keyof CustomNodeByKind>(
  kind: K,
  node: CustomNodeByKind[K],
  child: (node: OperationNode) => void,
  sql: (text: string) => void,
): void {
  CUSTOM_NODE_OPS[kind].compile(node, child, sql);
}

/** {@link FinalTableNode.create}, typed as the FROM/JOIN item it stands in for. */
export function finalTable(table: OperationNode): OperationNode {
  return asOperationNode(FinalTableNode.create(table));
}

/** Read the table expression a {@link FinalTableNode} wraps. */
export function unwrapFinalTable(node: { kind: string }): OperationNode {
  return (node as FinalTableNode).table;
}

/**
 * Calls `visit` on every node object under `value`, ClickHouse extra fields
 * included, parents before children. `visit` returns `false` to skip a
 * node's children.
 */
export function walkNodes(
  value: unknown,
  visit: (node: OperationNode) => boolean | void,
): void {
  if (!value || typeof value !== "object") return;
  if ("kind" in value && typeof value.kind === "string") {
    if (visit(value as OperationNode) === false) return;
  }
  for (const child of Object.values(value)) walkNodes(child, visit);
}

/**
 * `condition`, bracketed when AND-ing a predicate onto it would rebind it: the
 * compiler emits `and`/`or` chains without brackets, so `p and a or b` reads
 * as `(p and a) or b`. Brackets a top-level `or`.
 */
export function bracketForAnd(condition: OperationNode): OperationNode {
  return needsBracketsUnderAnd(condition)
    ? ParensNode.create(condition)
    : condition;
}

/** True when `node` would rebind if compiled as an operand of `and`. */
export function needsBracketsUnderAnd(node: OperationNode): boolean {
  if (ParensNode.is(node)) return false;
  if (OrNode.is(node)) return true;
  if (AndNode.is(node)) {
    return (
      needsBracketsUnderAnd(node.left) || needsBracketsUnderAnd(node.right)
    );
  }
  return false;
}

/**
 * `sql.ref("t.col")`: raw SQL with no text of its own around one column
 * reference. The one raw shape that compiles as an expression.
 */
export function isRawReference(
  node: OperationNode,
): node is RawNode & { parameters: readonly [ReferenceNode] } {
  return (
    RawNode.is(node) &&
    node.parameters.length === 1 &&
    ReferenceNode.is(node.parameters[0]) &&
    node.sqlFragments.every((fragment) => fragment === "")
  );
}
