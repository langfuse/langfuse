/**
 * ClickHouse-specific query-builder extensions for the Kysely dialect.
 *
 * Kysely has no native representation for several ClickHouse constructs, so
 * this file supplies them in three forms:
 *   - Plugins ({@link ArrayJoinPlugin}, {@link LimitByPlugin},
 *     {@link WithFillPlugin}) that attach a custom operation node
 *     (`ArrayJoinNode` / `LimitByNode` / `WithFillNode`) onto the select node
 *     during query transformation; the ClickHouse compiler renders them.
 *   - `$call` helpers ({@link arrayJoin}, {@link limitBy}, {@link withFill},
 *     {@link useFinal}) that apply those plugins while extending the builder's
 *     output row type, so produced aliases are type-checked and misspelled
 *     references are compile errors.
 *   - Typed expression helpers (`mapKeys`, `metadataValue`,
 *     `medianExact`, …) that build ClickHouse aggregates, map/array
 *     function calls and `metadata[key]` subscripts as real, parameter-bound
 *     nodes — never raw SQL strings — so they escape and compose like any other
 *     expression. They live in the topic modules under `extensions/` and are
 *     re-exported here.
 */
import {
  expressionBuilder,
  FromNode,
  IdentifierNode,
  JoinNode,
  SelectQueryNode,
  ValueNode,
  type Expression,
  type ExpressionBuilder,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
  type SelectQueryBuilder,
} from "kysely";

import {
  ArrayJoinNode,
  FinalTableNode,
  LimitByNode,
  WithFillNode,
  finalTable,
  type ArrayJoinVariant,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import { QueryCompileError } from "./errors";
import { describeRelation } from "./relations";
import { DEDUP_SPECS, type ClickHouseDatabase } from "./schema";
import { ClickHouseOperationNodeTransformer } from "./transformer";
import { type OperationNodeSource, toNode } from "./extensions/builders";
import { type IntervalValue } from "./extensions/dates";

export { typedValue } from "./extensions/values";
export { utcDateTime } from "./extensions/values";
export { literal } from "./extensions/values";
export { aliasRef } from "./extensions/values";
export { toBool } from "./extensions/values";
export { toStringValue } from "./extensions/values";
export { toFloat64OrNull } from "./extensions/values";
export { toNullable } from "./extensions/values";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { assumeNotNull } from "./extensions/values";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { cast } from "./extensions/values";
export { typedNull } from "./extensions/values";
export { toFloat64 } from "./extensions/values";
export { ifElse } from "./extensions/conditionals";
export { multiIf } from "./extensions/conditionals";
export { nullIf } from "./extensions/conditionals";
export { nullIfEmpty } from "./extensions/conditionals";
export { ifNull } from "./extensions/conditionals";
export { isNull } from "./extensions/conditionals";
export { greatest } from "./extensions/conditionals";
export { concat } from "./extensions/strings";
export { startsWith } from "./extensions/strings";
export { position } from "./extensions/strings";
export { positionCaseInsensitive } from "./extensions/strings";
export { endsWith } from "./extensions/strings";
export { lower } from "./extensions/strings";
export { lowerUTF8 } from "./extensions/strings";
export { tokens } from "./extensions/strings";
export { hasAllTokens } from "./extensions/strings";
export { leftUTF8 } from "./extensions/strings";
export { byteLength } from "./extensions/strings";
export { lengthUTF8 } from "./extensions/strings";
export { xxHash32 } from "./extensions/strings";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { cityHash64 } from "./extensions/strings";
export { arrayLength } from "./extensions/arrays";
export { arrayConcat } from "./extensions/arrays";
export { arraySort } from "./extensions/arrays";
export { notEmpty } from "./extensions/arrays";
export { empty } from "./extensions/arrays";
export { has } from "./extensions/arrays";
export { hasAny } from "./extensions/arrays";
export { hasAll } from "./extensions/arrays";
export { arrayDistinct } from "./extensions/arrays";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { arrayEnumerateUniq } from "./extensions/arrays";
export { arrayEnumerate } from "./extensions/arrays";
export { arrayElementAt } from "./extensions/arrays";
export { arraySlice } from "./extensions/arrays";
export { arraySum } from "./extensions/arrays";
export { flatten } from "./extensions/arrays";
export { countEqual } from "./extensions/arrays";
export { arrayJoinElements } from "./extensions/arrays";
/** @knipignore Part of the query compiler's helper surface for repository reads. */
export { arrayReverse } from "./extensions/arrays";
export { mapExists } from "./extensions/lambdas";
export { mapFilter } from "./extensions/lambdas";
export { arrayExists } from "./extensions/lambdas";
export { arrayFilter } from "./extensions/lambdas";
export { arrayExistsWithIndex } from "./extensions/lambdas";
export { arrayFirstIndex } from "./extensions/lambdas";
export { PARAM_NAME } from "./extensions/lambdas";
export { arrayMap } from "./extensions/lambdas";
export { tupleElement } from "./extensions/tuples";
export { tupleArrayField } from "./extensions/tuples";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { arraySize } from "./extensions/tuples";
export { tuple } from "./extensions/tuples";
export { tupleIn } from "./extensions/tuples";
export { mapKeys } from "./extensions/maps";
export { mapValues } from "./extensions/maps";
export { mapContains } from "./extensions/maps";
export { mapValue } from "./extensions/maps";
export { sumMapValuesWhereKeyContains } from "./extensions/maps";
export { mapLength } from "./extensions/maps";
export { toJSONString } from "./extensions/maps";
export { mapFromArrays } from "./extensions/maps";
export { emptyMap } from "./extensions/maps";
export { uniq } from "./extensions/aggregates";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { uniqCombined } from "./extensions/aggregates";
export { count } from "./extensions/aggregates";
export { medianExact } from "./extensions/aggregates";
export { anyValue } from "./extensions/aggregates";
export { rowNumber } from "./extensions/aggregates";
export { anyIf } from "./extensions/aggregates";
export { argMax } from "./extensions/aggregates";
export { countIf } from "./extensions/aggregates";
export { uniqIf } from "./extensions/aggregates";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { uniqCombinedIf } from "./extensions/aggregates";
export { avgIf } from "./extensions/aggregates";
export { minIf } from "./extensions/aggregates";
export { maxIf } from "./extensions/aggregates";
export { sumIf } from "./extensions/aggregates";
export { sumMapIf } from "./extensions/aggregates";
export { groupArray } from "./extensions/aggregates";
export { groupArrayIf } from "./extensions/aggregates";
export { groupUniqArray } from "./extensions/aggregates";
export { groupUniqArrayIf } from "./extensions/aggregates";
export { groupUniqArrayArray } from "./extensions/aggregates";
export { groupUniqArrayArrayIf } from "./extensions/aggregates";
export { sum } from "./extensions/aggregates";
export { sumMap } from "./extensions/aggregates";
export type { TemplateAggregate } from "./extensions/aggregates";
export type { TemplateAggregateResult } from "./extensions/aggregates";
export { templateAggregate } from "./extensions/aggregates";
export { quantile } from "./extensions/aggregates";
export { histogram } from "./extensions/aggregates";
export { argMaxIf } from "./extensions/aggregates";
export { latestNonEmpty } from "./extensions/aggregates";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { groupingSets } from "./extensions/grouping";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { rollup } from "./extensions/grouping";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { cube } from "./extensions/grouping";
/** @knipignore Keep this query compiler wrapper; it currently has only test callers. */
export { grouping } from "./extensions/grouping";
export { dateDiff } from "./extensions/dates";
export { formatDateTime } from "./extensions/dates";
export { toDate } from "./extensions/dates";
export { toStartOfMinute } from "./extensions/dates";
export { toStartOfHour } from "./extensions/dates";
export { toMonday } from "./extensions/dates";
export { toStartOfMonth } from "./extensions/dates";
export { toUnixTimestamp64Milli } from "./extensions/dates";
export type { IntervalUnit } from "./extensions/dates";
export type { IntervalValue } from "./extensions/dates";
export { interval } from "./extensions/dates";
export { minusInterval } from "./extensions/dates";
export { toStartOfInterval } from "./extensions/dates";
export { metadataMap } from "./extensions/metadata";
export { metadataValue } from "./extensions/metadata";
export { firstMetadataValue } from "./extensions/metadata";
export { metadataTokenPrefilter } from "./extensions/metadata";
export { metadataSubstringPrefilter } from "./extensions/metadata";

type ArrayJoinItem = {
  expression: OperationNodeSource;
  as: string;
};

/** Plugin that attaches an {@link ArrayJoinNode} onto the select node. */
class ArrayJoinPlugin implements KyselyPlugin {
  constructor(
    private readonly items: ReadonlyArray<ArrayJoinItem>,
    private readonly variant: ArrayJoinVariant = "default",
  ) {}

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    if (args.node.kind !== "SelectQueryNode") return args.node;
    const transformer = new ClickHouseOperationNodeTransformer();
    const node = transformer.transformNode(
      args.node,
    ) as ClickHouseSelectQueryNode;
    // `array join <expression> as <alias>, …`
    const arrayJoinNode = ArrayJoinNode.create(
      this.items.map((item) => ({
        expression: toNode(item.expression),
        alias: IdentifierNode.create(item.as),
      })),
      this.variant,
    );
    return {
      ...node,
      arrayJoins: [...(node.arrayJoins ?? []), arrayJoinNode],
    } as RootOperationNode;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

type LimitBySpec<DB, TB extends keyof DB> = {
  count: number;
  columns: (
    eb: ExpressionBuilder<DB, TB>,
  ) => ReadonlyArray<Expression<unknown>>;
};

/** Plugin that attaches a {@link LimitByNode} onto the select node. */
class LimitByPlugin implements KyselyPlugin {
  constructor(
    private readonly count: number,
    private readonly columns: ReadonlyArray<Expression<unknown>>,
  ) {}

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    if (args.node.kind !== "SelectQueryNode") return args.node;
    const transformer = new ClickHouseOperationNodeTransformer();
    const node = transformer.transformNode(
      args.node,
    ) as ClickHouseSelectQueryNode;
    return {
      ...node,
      // `limit <count> by <column>, …`
      limitBy: LimitByNode.create(
        ValueNode.createImmediate(this.count),
        this.columns.map(toNode),
      ),
    } as RootOperationNode;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

// Extract the element type `T` from an array-typed `Expression<T[]>`. `arrayJoin`
// uses it to give each produced alias the array's *element* type in the
// builder's output row (ARRAY JOIN yields one row per element, so a
// `mapValues(...)` expression of `V[]` surfaces the alias as `V`, not `V[]`).
// Resolves to `never` for a non-array expression.
type ElementOf<E> =
  E extends Expression<infer A>
    ? A extends ReadonlyArray<infer T>
      ? T
      : never
    : never;

/**
 * ARRAY JOIN clause as a `$call` step:
 * `qb.$call(arrayJoin((eb) => ({ alias: mapKeys(eb.ref("e.col")) })))`.
 * `items` receives the builder's expression builder, so its column references
 * are checked against the query's tables. Each entry's alias is added to the
 * builder's output row type, so consumers of the result (e.g. an outer query
 * selecting from a CTE body) can reference the produced columns and typos on
 * the alias name are compile errors. The element value type is opaque
 * (Kysely's Expression hides its type arg), so aliases surface as `unknown`.
 * The alias must still be projected in a `select` to appear in the emitted
 * SQL. Distinct from the `arrayJoin()` SELECT function.
 */
export function arrayJoin<
  DB,
  TB extends keyof DB,
  Items extends { [K in keyof Items]: Expression<ReadonlyArray<unknown>> },
>(
  items: (eb: ExpressionBuilder<DB, TB>) => Items,
  variant: ArrayJoinVariant = "default",
) {
  return <O>(
    qb: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<
    DB,
    TB,
    O & { [K in keyof Items]: ElementOf<Items[K]> }
  > => {
    const produced: Record<string, Expression<unknown>> = items(
      expressionBuilder(qb),
    );
    const list: ArrayJoinItem[] = Object.entries(produced).map(
      ([as, expression]) => ({ expression, as }),
    );
    return qb.withPlugin(
      new ArrayJoinPlugin(list, variant),
    ) as unknown as SelectQueryBuilder<
      DB,
      TB,
      O & { [K in keyof Items]: ElementOf<Items[K]> }
    >;
  };
}

/**
 * LIMIT BY clause as a `$call` step:
 * `qb.$call(limitBy({ count: 1, columns: (eb) => [eb.ref("e.span_id")] }))`
 * → `limit 1 by e.span_id`, after ORDER BY and before LIMIT.
 * `columns` receives the builder's expression builder, so its references are
 * checked against the query's tables.
 */
export function limitBy<DB, TB extends keyof DB>(spec: LimitBySpec<DB, TB>) {
  return <O>(
    qb: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<DB, TB, O> =>
    qb.withPlugin(
      new LimitByPlugin(spec.count, spec.columns(expressionBuilder(qb))),
    );
}

/** Plugin that attaches a {@link WithFillNode} onto the select node. */
class WithFillPlugin implements KyselyPlugin {
  constructor(private readonly node: WithFillNode) {}

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    if (!SelectQueryNode.is(args.node)) return args.node;
    const node: ClickHouseSelectQueryNode = {
      ...new ClickHouseOperationNodeTransformer().transformNode(args.node),
      withFill: this.node,
    };
    return node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/**
 * WITH FILL on the last ORDER BY item as a `$call` step:
 * `qb.orderBy(…).$call(withFill({ from: toDate(a), to: toDate(b), step: interval(1, "day") }))`
 * → `order by … with fill from toDate(a) to toDate(b) step toIntervalDay(1)`.
 * Compiling it without an ORDER BY throws.
 */
export function withFill(spec: {
  from: Expression<unknown>;
  to: Expression<unknown>;
  step: Expression<IntervalValue>;
}) {
  const node = WithFillNode.create(
    spec.from.toOperationNode(),
    spec.to.toOperationNode(),
    spec.step.toOperationNode(),
  );
  return <DB, TB extends keyof DB, O>(
    qb: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<DB, TB, O> => qb.withPlugin(new WithFillPlugin(node));
}

function wrapFinal(
  node: OperationNode,
  tables: ReadonlySet<string>,
): OperationNode {
  if (FinalTableNode.is(node)) return node;
  const name = describeRelation(node).table?.table.identifier.name;
  return name && tables.has(name) ? finalTable(node) : node;
}

/**
 * Plugin that marks named physical tables for `FINAL`. Walks this select's
 * FROM/JOIN table expressions only — apply it on the builder that owns the
 * scores (or other ReplacingMergeTree) relation, including a CTE body.
 */
class FinalPlugin implements KyselyPlugin {
  constructor(private readonly tables: ReadonlySet<string>) {}

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    if (args.node.kind !== "SelectQueryNode") return args.node;
    const transformer = new ClickHouseOperationNodeTransformer();
    const node = transformer.transformNode(
      args.node,
    ) as ClickHouseSelectQueryNode;
    const froms = (node.from?.froms ?? []).map((from) =>
      wrapFinal(from, this.tables),
    );
    // `join <table> final on <caller on>`, the ON kept as-is.
    const joins = (node.joins ?? []).map((join) => {
      const table = wrapFinal(join.table, this.tables);
      if (table === join.table) return join;
      return join.on
        ? JoinNode.createWithOn(join.joinType, table, join.on.on)
        : JoinNode.create(join.joinType, table);
    });
    return {
      ...node,
      // cloneWithFroms appends; replacing the list avoids
      // `FROM scores AS s, scores AS s FINAL`.
      ...(node.from ? { from: FromNode.create(froms) } : {}),
      ...(joins.length > 0 ? { joins } : {}),
    } as RootOperationNode;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/**
 * `FROM <table> FINAL` / `JOIN <table> AS alias FINAL` as a `$call` step:
 * `qb.$call(useFinal(["scores"]))`. Tables declared `dedup: none` (immutable
 * at read time, including the events relations) cannot take FINAL.
 */
export function useFinal(tables: ReadonlyArray<keyof ClickHouseDatabase>) {
  for (const table of tables) {
    if (DEDUP_SPECS[table]?.strategy === "none") {
      throw new QueryCompileError(
        `Cannot apply FINAL to ${table}: declared immutable (dedup strategy none).`,
      );
    }
  }
  const names = new Set<string>(tables);
  return <DB, TB extends keyof DB, O>(
    qb: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<DB, TB, O> => qb.withPlugin(new FinalPlugin(names));
}
