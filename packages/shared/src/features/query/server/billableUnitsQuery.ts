/**
 * Dashboard charts over billable units: the `billable-units` view, on v1
 * and v2 alike.
 *
 * - Data: the append-only `billable_events` ledger, one row per ingestion
 *   of a trace, observation, score or topic facet summary. A chart groups
 *   the rows by unit type and environment and counts distinct units.
 * - Single level only: one select aggregates the ledger rows; the measure
 *   counts distinct units itself, so no inner select per unit is needed.
 * - Rejects a `metadata` filter, which the ledger has no column for, and
 *   every query on a deployment in `legacy` write mode.
 */
import { type InclusiveTimeWindow } from "../../../query-ast/timeWindow";
import { expressionBuilder, type Expression, type SqlBool } from "kysely";
import { env } from "../../../env";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { billableUnitsView } from "../dataModel";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import { uniq } from "../../../server/query-ast/extensions";
import {
  billableUnitsDimension,
  billableUnitsFilterCondition,
  billableUnitsMeasure,
  ingestedAtCondition,
  type BillableUnitsDb,
} from "./billableUnitsRegistry";
import { defineAstView, type ViewPlan, type ViewSource } from "./astViewQuery";

/** A dashboard filter as one WHERE condition over `b`. */
type BillableUnitsFilter = Expression<SqlBool>;

/** The builder the view's entries read, detached from the query. */
const billableUnitsEb = expressionBuilder<BillableUnitsDb, "b">();

/**
 * The billable-units view on the query AST: its entries and filter
 * conditions from `billableUnitsRegistry.ts`.
 *
 * Rows: the ledger rows ingested in the query window.
 *
 * Relations: none; the view declares no `tableRelations`.
 *
 * Plan: level `single`; rejects every query on a deployment in `legacy`
 * write mode.
 *
 * Level: single-level, whatever `enableSingleLevelOptimization` says, so
 * the view declares no `perEntity`.
 *
 * Source: the ledger alone; the window applies to `ingested_at` in whole
 * seconds (`ingestedAtCondition`), after the filters.
 *
 * A query without metrics counts distinct units, not ledger rows
 * (`metriclessCount`).
 */
export const billableUnitsAstView = defineAstView<
  BillableUnitsDb,
  "b",
  BillableUnitsFilter
>({
  serves: [billableUnitsView],
  lowerFilter: (column, condition) =>
    billableUnitsFilterCondition(billableUnitsEb, column, condition),
  plan: planBillableUnits,
  source: ({ window, filters }) => astBillableUnitsSource(window, filters),
  dimension: (dimension) =>
    billableUnitsDimension(dimension.name)(billableUnitsEb),
  measure: (metric) =>
    billableUnitsMeasure(metric.measureName)(billableUnitsEb),
  bucketValues: () => ({
    time: billableUnitsEb.ref("b.ingested_at"),
    entity: (field) => billableUnitsDimension(field)(billableUnitsEb),
  }),
  // A unit has a ledger row per ingestion, so `count(*)` would count rows.
  metriclessCount: () => uniq(billableUnitsMeasure("count")(billableUnitsEb)),
});

/**
 * Always level `single`. Throws `InvalidRequestError` on a deployment in
 * `legacy` write mode: the ledger's observations and traces come from the
 * events tables, which such a deployment never writes, so it would count
 * only scores.
 */
function planBillableUnits(): ViewPlan {
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
    throw new InvalidRequestError(
      "Billable units are not available on this deployment",
    );
  }
  return { level: "single" };
}

/**
 * The ledger rows the query aggregates: those passing the filters, in query
 * order, and ingested in the query window.
 */
function astBillableUnitsSource(
  window: InclusiveTimeWindow,
  filters: BillableUnitsFilter[],
): ViewSource<BillableUnitsDb, "b"> {
  return filters
    .reduce(
      (source, filter) => source.where(filter),
      getClickhouseKysely().selectFrom("billable_events as b"),
    )
    .where((eb) => ingestedAtCondition(eb, ">=", window.from))
    .where((eb) => ingestedAtCondition(eb, "<=", window.to));
}
