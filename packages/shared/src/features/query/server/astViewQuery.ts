/**
 * The dashboard views that compile through the query AST, as declarations: an
 * {@link AstView} supplies what differs per view (filter lowering, plan and
 * level, FROM/JOIN/WHERE, the per-entry expressions, the inner select's
 * keys), and {@link defineAstView} runs the steps every such view shares, in
 * one order, so every view validates a query in the same order. Server-only:
 * the declarations the client reads stay in `dataModel.ts`.
 *
 * A view's plan is what it decides about a query before any SQL is built:
 * the query's level (`single`: one select over the source rows; `two`: an
 * inner select of one row per entity, then an outer select over those) and
 * any choice its source reads, such as the pairExpand dimension the
 * observations view ARRAY JOINs or the relations the score views join.
 *
 * One query through the driver (left: shared steps, right: the view's hooks):
 *
 *   query ── map dimensions, metrics, bucket; validate filters
 *     │       └─ each filter ──────────────────────▶ lowerFilter ──▶ F
 *     ▼
 *   ViewQueryInput<F>   view, ctx, dimensions, metrics, bucket, filters
 *     │  + relations, filterRelations (each checked against the declaration)
 *     ▼
 *   PlanInput<F> ─────────────────────────────────▶ plan ──▶ P (level + view data)
 *     │  validate ORDER BY; + plan, window
 *     ▼
 *   SourceInput<F, P> ────────────────────────────▶ source ──▶ FROM/JOIN/WHERE
 *     │
 *     ▼  level single: one select over the source
 *        level two:    inner select per perEntity.keys, then outer select
 *        each output column ──▶ dimension | measure | bucketValues
 *     ▼
 *   compile ──▶ { query, parameters }
 */
import type {
  AliasableExpression,
  SelectQueryBuilder,
  StringReference,
} from "kysely";
import { conditionFromFilter } from "../../../query-ast/filterStateCodec";
import type { PredicateCondition } from "../../../query-ast/predicate";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import { QueryCompileError } from "../../../server/query-ast/errors";
import { aliasRef, utcDateTime } from "../../../server/query-ast/extensions";
import type { Condition } from "../../../server/repositories/events-predicate";
import type { QueryType, ViewDeclarationType, ViewVersion } from "../types";
import type { QueryLevel } from "./registryEntry";
import {
  type AppliedBucketingDimension,
  type AppliedDimensionType,
  type AppliedMetricType,
  type BucketValues,
  type FilterColumn,
  type TimeWindow,
  applyBucketingDimension,
  assertKnownRelationTables,
  astBucketSelection,
  astInnerMetrics,
  astOuterClauses,
  astOuterSelect,
  astSingleLevelMetrics,
  canUseSingleLevelQuery,
  collectFilterRelationTables,
  collectRelationTables,
  compileWithOuterClauses,
  dimensionAlias,
  mapDimensions,
  mapMetrics,
  resolveFilterColumn,
  validateAndProcessOrderBy,
  validateFilters,
  withRequiredDimensions,
} from "./viewQuerySteps";

/** What `QueryBuilder` knows about one `build` call besides the query and its view. */
export type BuildContext = {
  /**
   * Row conditions over the events rows `e`, built by the caller; empty for
   * most calls. Only a view whose spec sets `takesEventsConditions` reads
   * them; the driver rejects them for any other.
   * Each is any boolean expression, AND/OR trees included; the list is ANDed.
   */
  extraEventsConditions: readonly Condition[];
  /** The project the query is compiled for (tenancy). */
  projectId: string;
  version: ViewVersion;
  /** Histogram bins and row limit. */
  chartConfig: { bins?: number; row_limit?: number } | undefined;
  /** The caller allows a single-level query where the view can build one. */
  enableSingleLevelOptimization: boolean;
  /** The project never updates its scores, so they are read without `FINAL`. */
  skipScoresFinal: boolean;
  /**
   * The project is on the large-grouping allowlist: its query may group by a
   * metadata value or payload column (`ClickhouseCompileOptions`).
   */
  allowLargeGroupings: boolean;
  /** Read by the v2 traces view only: the longest window it restricts to root events on; 0: every window. */
  rootEventConditionMaxWindowHours: number;
};

/**
 * What the hooks after filter lowering read: the declaration the query was
 * dispatched for, the call's context, the query's mapped dimensions
 * (required ones included), metrics and bucket, and its filters as the view
 * lowered them (`F`).
 */
export type ViewQueryInput<F> = {
  view: ViewDeclarationType;
  ctx: BuildContext;
  dimensions: AppliedDimensionType[];
  metrics: AppliedMetricType[];
  bucket: AppliedBucketingDimension;
  filters: F[];
};

/**
 * What `plan` reads: {@link ViewQueryInput} and the relations the query
 * reads, each checked against the declaration. The events views' filters
 * name none: no events dimension declares a `relationTable`.
 */
export type PlanInput<F> = ViewQueryInput<F> & {
  /** The relations of the dimensions, measures and entity bucket. */
  relations: ReadonlySet<string>;
  /** The relations of the dimensions the filters name, in filter order. */
  filterRelations: ReadonlySet<string>;
};

/** What `source` reads: {@link PlanInput}, the view's plan and the query's time window. */
type SourceInput<F, P> = PlanInput<F> & { plan: P; window: TimeWindow };

/** What every view's `plan` returns: the query's level, besides what the view adds. */
export type ViewPlan = { level: QueryLevel };

/** The FROM, JOINs and WHERE a view's selects read, typed over `Base`. */
export type ViewSource<DB, Base extends keyof DB & string> = SelectQueryBuilder<
  DB,
  Base,
  {}
>;

/**
 * What one AST view supplies. `DB` and `Base` type the view's source: the
 * relations it can read and the one every select reads (`e` for the events
 * views, `scores` for the score views). The entry hooks take no builder:
 * each view builds its expressions with its own builder detached from the
 * query, typed over `Base`, and an entry that reads a joined relation builds
 * a builder with that relation by name in its own module. `F` is a lowered
 * dashboard filter, `P` the view's plan, which its source reads.
 */
export type AstView<
  DB,
  Base extends keyof DB & string,
  F,
  P extends ViewPlan = ViewPlan,
> = {
  /**
   * The declarations it compiles; one in both version maps serves v1 and v2.
   * Dispatch matches by object identity: list the `dataModel.ts` declaration
   * itself, since a copy or spread of it stays on the SQL-text builder.
   */
  serves: readonly ViewDeclarationType[];
  /**
   * The source reads one row per events row as `e` and ANDs
   * `ctx.extraEventsConditions` into its WHERE. Unset: the driver throws
   * `QueryCompileError` for a call with extra conditions, so a view that
   * would ignore them never returns unconditioned rows.
   */
  takesEventsConditions?: true;
  /**
   * One dashboard filter's condition, on the column
   * {@link resolveFilterColumn} resolved. Filters on the time dimension
   * arrive here too, besides the `window` the source applies. The view lowers
   * through its registry: the events views through the `filter` entries
   * (`EventsFieldLowering`), the score views through a `FieldLowering` that
   * `lowerFieldCondition` applies.
   */
  lowerFilter: (
    column: FilterColumn,
    condition: PredicateCondition,
    view: ViewDeclarationType,
  ) => F;
  /** The query's plan: its level, and what the view decides from its relations. */
  plan: (input: PlanInput<F>) => P;
  /**
   * FROM, JOINs, ARRAY JOIN and WHERE. The driver adds no time predicate:
   * the source applies `window`.
   */
  source: (input: SourceInput<F, P>) => ViewSource<DB, Base>;
  /**
   * A dimension's value in the single-level select or the inner select; the
   * driver aliases it `dimensionAlias(dimension)`, which the outer clauses
   * reference. Not called for a pairExpand dimension: the driver selects
   * its ARRAY JOIN alias.
   */
  dimension: (
    dimension: AppliedDimensionType,
    level: QueryLevel,
  ) => AliasableExpression<unknown>;
  /**
   * A measure's value. At level `single`, the per-row value the metric's
   * aggregation wraps. At level `two`, one value per entity row, which the
   * outer select aggregates: `atLevel` for a column of the entity's rows,
   * an aggregate over those rows (a per-trace count) as it is. Omitting
   * `atLevel` at level `two` selects a non-aggregate under GROUP BY, which
   * only ClickHouse rejects, so a view needs one executed two-level case.
   */
  measure: (
    metric: AppliedMetricType,
    level: QueryLevel,
  ) => AliasableExpression<unknown>;
  /**
   * Whether `dimension` is exempt from the large-grouping check: its value
   * reads a large column but stays short (an id the ingestion writes). A
   * query with an exempt dimension compiles with `allowLargeGroupings` for
   * every project. Unset: no dimension is exempt.
   */
  groupsByLargeValue?: (dimension: AppliedDimensionType) => boolean;
  /** The time column the time bucket truncates and the values an entity bucket reads. */
  bucketValues: () => BucketValues;
  /**
   * The aggregate a single-level query without metrics selects as `count`;
   * default `count(*)`. A view whose rows are not one per counted unit sets
   * it, so the count reads units, not rows. Level `two` does not read it.
   */
  metriclessCount?: () => AliasableExpression<unknown>;
  /**
   * The inner select of a two-level query, one row per entity: the keys it
   * selects and groups by, and its alias. A view without it is single-level
   * only: a plan of level `two` throws `QueryCompileError`.
   */
  perEntity?: PerEntity<DB, Base>;
};

/** The keys and alias of a two-level query's inner select ({@link AstView}). */
type PerEntity<DB, Base extends keyof DB & string> = {
  keys: readonly StringReference<DB, Base>[];
  alias: string;
};

/** The level of a view whose only rule is `canUseSingleLevelQuery`, when the caller allows one. */
export const levelIfAllowed = ({
  ctx,
  dimensions,
  metrics,
}: ViewQueryInput<unknown>): QueryLevel =>
  ctx.enableSingleLevelOptimization &&
  canUseSingleLevelQuery(dimensions, metrics)
    ? "single"
    : "two";

/** `QueryBuilder.build` for the declarations of one AST view. */
export type AstViewBuilder = (
  query: QueryType,
  view: ViewDeclarationType,
  ctx: BuildContext,
) => { query: string; parameters: Record<string, unknown> };

/**
 * One AST view, ready for dispatch: {@link astViewsByDeclaration} turns a
 * list of these into the map `QueryBuilder` looks a declaration up in.
 */
type DefinedAstView = {
  /** The declarations this view compiles: the map's keys. */
  serves: readonly ViewDeclarationType[];
  /**
   * The shared driver run with this view's hooks. It takes the declaration
   * as its `view` argument, always one of `serves`, because one AST view can
   * serve several (the score view serves four) and the declaration decides
   * the query's dimensions, measures and segments.
   */
  build: AstViewBuilder;
};

/**
 * Binds `spec` to the shared driver ({@link buildAstViewQuery}). The result
 * hides the spec's type parameters, so views of different types share one
 * list.
 */
export function defineAstView<
  DB,
  Base extends keyof DB & string,
  F,
  P extends ViewPlan = ViewPlan,
>(spec: AstView<DB, Base, F, P>): DefinedAstView {
  return {
    serves: spec.serves,
    build: (query, view, ctx) => buildAstViewQuery(spec, query, view, ctx),
  };
}

/**
 * The builders of `astViews`, keyed by the declaration objects they serve.
 * Throws `QueryCompileError` for a declaration two of them serve.
 */
export function astViewsByDeclaration(
  astViews: readonly DefinedAstView[],
): ReadonlyMap<ViewDeclarationType, AstViewBuilder> {
  const byDeclaration = new Map<ViewDeclarationType, AstViewBuilder>();
  for (const { serves, build } of astViews) {
    for (const declaration of serves) {
      if (byDeclaration.has(declaration)) {
        throw new QueryCompileError(
          `View "${declaration.name}" is served by two AST views.`,
        );
      }
      byDeclaration.set(declaration, build);
    }
  }
  return byDeclaration;
}

/**
 * Throws `QueryCompileError` for non-empty `extraEventsConditions` on a view that
 * does not take them (`takes`), which would return rows without them.
 */
export function assertTakesExtraEventsConditions(
  takes: boolean,
  view: ViewDeclarationType,
  version: ViewVersion,
  extraEventsConditions: readonly Condition[],
): void {
  if (extraEventsConditions.length > 0 && !takes) {
    throw new QueryCompileError(
      `View "${view.name}" (${version}) takes no extra row conditions.`,
    );
  }
}

/**
 * The SQL and parameters of `query` on `view`, built with `spec`. Throws
 * `QueryCompileError` for `ctx.extraEventsConditions` on a spec without
 * `takesEventsConditions`. The steps, in order:
 * 1. Map the query's dimensions and metrics, apply the bucket, add the
 *    dimensions a metric requires.
 * 2. Validate the filters and lower each with `lowerFilter`.
 * 3. Collect the relations of the output and of the filters; throw for one
 *    the declaration does not list.
 * 4. `plan`: the level, and what the view decides. Level `two` throws
 *    `QueryCompileError` for a view without `perEntity`.
 * 5. Validate ORDER BY.
 * 6. `source`: FROM, JOINs, WHERE.
 * 7. Select at the plan's level, add the outer clauses, compile.
 *
 * At level `two`, the inner select is
 *
 *   select <perEntity.keys>, <dimensions>, <bucket>, <measures>
 *   from <source>
 *   group by <perEntity.keys>, <each exploded or pairExpand dimension>
 *
 * aliased `perEntity.alias`; the outer select aggregates its rows.
 */
function buildAstViewQuery<
  DB,
  Base extends keyof DB & string,
  F,
  P extends ViewPlan,
>(
  spec: AstView<DB, Base, F, P>,
  query: QueryType,
  view: ViewDeclarationType,
  ctx: BuildContext,
): { query: string; parameters: Record<string, unknown> } {
  assertTakesExtraEventsConditions(
    spec.takesEventsConditions === true,
    view,
    ctx.version,
    ctx.extraEventsConditions,
  );
  const requestedDimensions = mapDimensions(query.dimensions, view);
  const metrics = mapMetrics(query.metrics, view);
  const bucket = applyBucketingDimension(query, view, ctx.version);
  const dimensions = withRequiredDimensions(requestedDimensions, metrics, view);
  validateFilters(query.filters, view);
  const filters = query.filters.map((filter) =>
    spec.lowerFilter(
      resolveFilterColumn(view, filter.column),
      conditionFromFilter(filter),
      view,
    ),
  );
  const input: ViewQueryInput<F> = {
    view,
    ctx,
    dimensions,
    metrics,
    bucket,
    filters,
  };
  const relations = collectRelationTables(dimensions, metrics, bucket);
  assertKnownRelationTables(view, relations);
  const filterRelations = collectFilterRelationTables(
    view,
    query.filters.map((filter) => resolveFilterColumn(view, filter.column)),
  );
  assertKnownRelationTables(view, filterRelations);
  const plan = spec.plan({ ...input, relations, filterRelations });
  const perEntity = plan.level === "two" ? perEntityOf(spec, view) : undefined;
  const orderBy = validateAndProcessOrderBy(
    query.orderBy,
    dimensions,
    metrics,
    bucket,
  );
  const from = new Date(query.fromTimestamp);
  const to = new Date(query.toTimestamp);
  const window: TimeWindow = {
    from: utcDateTime(from),
    to: utcDateTime(to),
    instants: { from, to },
    durationMs: to.getTime() - from.getTime(),
  };
  const source = spec.source({
    ...input,
    relations,
    filterRelations,
    plan,
    window,
  });
  const outerClauses = astOuterClauses(
    query,
    dimensions,
    bucket,
    orderBy,
    ctx.chartConfig?.row_limit,
  );

  const selectInput = {
    source,
    dimensions,
    metrics,
    bucket,
    bins: ctx.chartConfig?.bins,
  };
  const compileOptions = {
    allowLargeGroupings:
      ctx.allowLargeGroupings ||
      dimensions.some((dimension) => spec.groupsByLargeValue?.(dimension)),
  };
  if (perEntity === undefined) {
    return compileWithOuterClauses(
      ctx.projectId,
      outerClauses,
      singleLevelSelect(spec, selectInput),
      compileOptions,
    );
  }
  return compileWithOuterClauses(
    ctx.projectId,
    outerClauses,
    twoLevelSelect(spec, perEntity, selectInput),
    compileOptions,
  );
}

/**
 * The `perEntity` of `spec`, for a plan of level `two`. Throws
 * `QueryCompileError` for a view without one: it is single-level only.
 */
function perEntityOf<DB, Base extends keyof DB & string, F, P extends ViewPlan>(
  spec: AstView<DB, Base, F, P>,
  view: ViewDeclarationType,
): PerEntity<DB, Base> {
  if (!spec.perEntity) {
    throw new QueryCompileError(
      `View "${view.name}" has no perEntity, so its plan cannot be level two.`,
    );
  }
  return spec.perEntity;
}

/** What both select shapes read: the view's source and the query's mapped output. */
type AstSelectInput<DB, Base extends keyof DB & string> = {
  source: ViewSource<DB, Base>;
  dimensions: AppliedDimensionType[];
  metrics: AppliedMetricType[];
  bucket: AppliedBucketingDimension;
  /** Histogram bins (`chartConfig.bins`). */
  bins: number | undefined;
};

/**
 * A dimension in the single-level select or the inner select: the view's
 * value aliased `dimensionAlias(dimension)`, or the bare ARRAY JOIN alias
 * of a pairExpand dimension.
 */
function dimensionSelection<
  DB,
  Base extends keyof DB & string,
  F,
  P extends ViewPlan,
>(
  spec: AstView<DB, Base, F, P>,
  dimension: AppliedDimensionType,
  level: QueryLevel,
) {
  const alias = dimensionAlias(dimension);
  if (dimension.pairExpand) return getClickhouseKysely().dynamic.ref(alias);
  return spec.dimension(dimension, level).as(alias);
}

/** One select over the source rows, aggregating them per output group. */
function singleLevelSelect<
  DB,
  Base extends keyof DB & string,
  F,
  P extends ViewPlan,
>(
  spec: AstView<DB, Base, F, P>,
  { source, dimensions, metrics, bucket, bins }: AstSelectInput<DB, Base>,
) {
  return source.select((eb) => [
    ...dimensions.map((d) => dimensionSelection(spec, d, "single")),
    ...astBucketSelection(bucket, "single", spec.bucketValues()),
    ...astSingleLevelMetrics(
      eb,
      metrics,
      (metric) => spec.measure(metric, "single"),
      bins,
      spec.metriclessCount?.(),
    ),
  ]);
}

/**
 * The outer select over an inner select of one row per entity
 * (`perEntity.keys`), aggregating those rows per output group. An exploded
 * or pairExpand dimension has one inner row per element, so the inner
 * select also groups by its alias, after the keys.
 */
function twoLevelSelect<
  DB,
  Base extends keyof DB & string,
  F,
  P extends ViewPlan,
>(
  spec: AstView<DB, Base, F, P>,
  perEntity: PerEntity<DB, Base>,
  { source, dimensions, metrics, bucket, bins }: AstSelectInput<DB, Base>,
) {
  const db = getClickhouseKysely();
  const keys = perEntity.keys.map((key) => db.dynamic.ref(key));
  const perElementKeys = dimensions
    .filter((d) => d.explodeArray || d.pairExpand)
    .map((d) => aliasRef(dimensionAlias(d)));
  const inner = source
    .select((eb) => [
      ...keys,
      ...dimensions.map((d) => dimensionSelection(spec, d, "two")),
      ...astBucketSelection(bucket, "two", spec.bucketValues()),
      ...astInnerMetrics(eb, metrics, (metric) => spec.measure(metric, "two")),
    ])
    .groupBy([...keys, ...perElementKeys]);
  return astOuterSelect(
    inner.as(perEntity.alias),
    dimensions,
    bucket,
    metrics,
    bins,
  );
}
