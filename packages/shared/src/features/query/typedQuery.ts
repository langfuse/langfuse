/**
 * Dashboard query types keyed by view and version, for queries built in code:
 * a dimension, measure or literal filter column the view's declaration lacks
 * fails to type-check. A query whose view comes from stored data or user
 * input keeps the wide `QueryType`. Client-safe: types only, plus one brand.
 */
import { type z } from "zod";
import { type FilterCondition } from "../../types";
import {
  type BILLABLE_UNITS_FILTER_COLUMNS,
  type TypedViewDeclarations,
} from "./dataModel";
import {
  type metricAggregations,
  type QueryType,
  type ViewVersion,
} from "./types";

/**
 * A view a dashboard query can name in every version, e.g. `"observations"`
 * or `"scores-listable-count"`. A (view, version) pair resolves to its
 * declaration through `viewDeclarations`: v2 `observations` is
 * `eventsObservationsView`.
 */
export type TypedViewName = keyof TypedViewDeclarations[ViewVersion];

/**
 * The declaration of view `V` in version `Ver`. A version union yields the
 * union of the declarations, so `keyof` on its parts keeps only the names
 * every version has.
 */
type Declaration<
  V extends TypedViewName,
  Ver extends ViewVersion,
> = TypedViewDeclarations[Ver][V];

/** A dimension of view `V` in every version of `Ver`: `isRootObservation` on `"observations"` in v2, not in v1 or `ViewVersion`. */
export type DimensionName<
  V extends TypedViewName,
  Ver extends ViewVersion,
> = keyof Declaration<V, Ver>["dimensions"] & string;

/** A measure of view `V` in every version of `Ver`: `traceId` on `"observations"` in v2, not in v1 or `ViewVersion`. */
export type MeasureName<
  V extends TypedViewName,
  Ver extends ViewVersion,
> = keyof Declaration<V, Ver>["measures"] & string;

/** The dimensions of declaration `D` without `pairExpand`, which no filter can target. */
type FilterableDimension<D extends Declaration<TypedViewName, ViewVersion>> = {
  [K in keyof D["dimensions"]]: D["dimensions"][K] extends {
    pairExpand: object;
  }
    ? never
    : K;
}[keyof D["dimensions"]];

/**
 * The filter columns of each declaration in the union `D` as the keys of one
 * object per declaration, so `keyof` of the union keeps the columns every
 * declaration accepts.
 */
type FilterColumnKeys<D extends Declaration<TypedViewName, ViewVersion>> =
  D extends Declaration<TypedViewName, ViewVersion>
    ? Record<FilterableDimension<D> | D["timeDimension"] | "metadata", true>
    : never;

/**
 * A column a literal filter on view `V` can name in every version of `Ver`:
 * a dimension other than a `pairExpand` one, the view's time dimension by its
 * SQL name (`start_time`, `timestamp`), or `metadata`. Billable units take
 * only `BILLABLE_UNITS_FILTER_COLUMNS`, the list their validator reads. It
 * accepts `isRootObservation` on `"observations"` and rejects `traceName` on
 * `"traces"`, whose dimension is `name`. Only the name is checked here;
 * `validateFilters` checks the filter `type` against the column at run time.
 */
export type FilterColumnName<
  V extends TypedViewName,
  Ver extends ViewVersion,
> = [V] extends ["billable-units"]
  ? (typeof BILLABLE_UNITS_FILTER_COLUMNS)[number]
  : keyof FilterColumnKeys<Declaration<V, Ver>> & string;

/** `FilterCondition` with its `column` narrowed to `C`, per filter type. */
type FilterOnColumn<F, C extends string> = F extends unknown
  ? Omit<F, "column"> & { column: C }
  : never;

/** A literal filter on view `V` in every version of `Ver`. */
export type TypedFilter<
  V extends TypedViewName,
  Ver extends ViewVersion,
> = FilterOnColumn<FilterCondition, FilterColumnName<V, Ver>>;

declare const mappedViewFilterBrand: unique symbol;

/**
 * A filter whose column a UI-table mapping chose at run time, e.g. one of the
 * dashboard's global filters. A typed query accepts it unchecked; a filter
 * object written in code carries no brand, so its column is checked. An error
 * that `[mappedViewFilterBrand]` is missing on a literal filter means the
 * literal's column is wrong: fix the column, never wrap a literal in
 * `mappedViewFilters`.
 */
export type MappedViewFilter = FilterCondition & {
  readonly [mappedViewFilterBrand]: true;
};

/**
 * mappedViewFilters marks filters mapped onto a view's columns at run time as
 * `MappedViewFilter`, so a typed query takes them next to its literal
 * filters. The brand exists only in the type; the filters are returned as is.
 */
export function mappedViewFilters(
  filters: FilterCondition[],
): MappedViewFilter[] {
  return filters as MappedViewFilter[];
}

/**
 * A dashboard query on view `V` whose dimensions, measures and literal filter
 * columns exist in every version of `Ver`. `Ver` is a single version where
 * the caller knows it and `ViewVersion` where the version is chosen at run
 * time. `orderBy` stays a string: it takes dimension, measure and
 * `<aggregation>_<measure>` names alike.
 */
export type TypedQuery<V extends TypedViewName, Ver extends ViewVersion> = Omit<
  QueryType,
  "view" | "dimensions" | "metrics" | "filters" | "entityDimension"
> & {
  view: V;
  dimensions: { field: DimensionName<V, Ver> }[];
  metrics: {
    measure: MeasureName<V, Ver>;
    aggregation: z.infer<typeof metricAggregations>;
  }[];
  filters: (TypedFilter<V, Ver> | MappedViewFilter)[];
  entityDimension?: { field: DimensionName<V, Ver> } | null;
};

/**
 * The fields of typed query `A` and typed query `B` alike, for one object
 * spread into both: its `metrics`, for example, name only measures both views
 * have. `view` is left out, since the two queries' views differ.
 */
export type SharedQueryParts<A, B> = Partial<Omit<A, "view"> & Omit<B, "view">>;

/**
 * dashboardQuery types a query on `view` for `version`, where code picks the
 * view or its fields by version: `dashboardQuery("v2", "observations", …)`
 * in one branch, `dashboardQuery("v1", "traces", …)` in the other, or
 * `dashboardQuery(metricsVersion, …)` for fields both versions have.
 * `version` only selects the field types; the query is returned unchanged.
 */
export function dashboardQuery<
  Ver extends ViewVersion,
  V extends TypedViewName,
>(
  _version: Ver,
  view: V,
  query: Omit<TypedQuery<V, Ver>, "view">,
): TypedQuery<V, Ver> {
  // `Omit` doesn't stop a non-literal argument from carrying a `view`
  // property; spreading `view` last keeps the one the fields were checked on.
  return { ...query, view };
}
