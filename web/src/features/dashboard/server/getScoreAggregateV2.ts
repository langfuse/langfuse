import { type FilterState } from "@langfuse/shared";
import { type SharedQueryParts, type TypedQuery } from "@langfuse/shared/query";
import { executeQuery } from "@langfuse/shared/query/server";
import { type DatabaseRow } from "@/src/server/api/services/sqlInterface";
import { mapLegacyUiTableFilterToView } from "../lib/dashboardUiTableToViewMapping";
import { prepareScoresNumericV2Params } from "./prepareScoresNumericV2Params";

export async function getScoreAggregateV2({
  projectId,
  filter,
  executionOptions,
}: {
  projectId: string;
  filter: FilterState;
  executionOptions?: Parameters<typeof executeQuery>[4];
}): Promise<DatabaseRow[]> {
  // prepareScoresNumericV2Params also applies LEGACY_CAMEL_CASE_MAP for
  // scoreHistogram callers. For score-aggregate calls, the only camelCase
  // column is "scoreTimestamp" which is stripped as a time filter before
  // LEGACY_CAMEL_CASE_MAP runs, making the normalization step a no-op here.
  const { fromIso, toIso, mappedFilters } =
    prepareScoresNumericV2Params(filter);

  // Non-time filters in their original form — used for categorical query
  // filter mapping and value filter detection below.
  const nonTimeFilters = filter.filter(
    (f) => f.column !== "scoreTimestamp" && f.column !== "startTime",
  );

  const baseQuery = {
    dimensions: [{ field: "name" }, { field: "source" }, { field: "dataType" }],
    timeDimension: null,
    fromTimestamp: fromIso,
    toTimestamp: toIso,
    orderBy: [{ field: "sum_count", direction: "desc" as const }],
  } satisfies SharedQueryParts<
    TypedQuery<"scores-numeric", "v2">,
    TypedQuery<"scores-categorical", "v2">
  >;

  const numericQuery: TypedQuery<"scores-numeric", "v2"> = {
    ...baseQuery,
    view: "scores-numeric",
    metrics: [
      { measure: "count", aggregation: "sum" },
      { measure: "value", aggregation: "avg" },
    ],
    filters: mappedFilters,
  };

  // The scores-categorical view has no "value" dimension, so we handle value
  // filters manually: categorical scores always have value=0 in ClickHouse, so
  // value=0 should include all categoricals, while any other value filter
  // (e.g. value=1) should exclude them. This matches v1 behavior where numeric
  // and categorical scores are queried together in a single SQL statement.
  const valueFilter = nonTimeFilters.find((f) => f.column === "value");
  const skipCategorical =
    valueFilter && "value" in valueFilter && valueFilter.value !== 0;
  const categoricalFilters = nonTimeFilters.filter((f) => f.column !== "value");

  const categoricalQuery: TypedQuery<"scores-categorical", "v2"> = {
    ...baseQuery,
    view: "scores-categorical",
    metrics: [{ measure: "count", aggregation: "sum" }],
    filters: mapLegacyUiTableFilterToView(
      "scores-categorical",
      categoricalFilters,
    ),
  };

  const [numericResults, categoricalResults] = await Promise.all([
    executeQuery(projectId, numericQuery, "v2", false, executionOptions),
    skipCategorical
      ? Promise.resolve([])
      : executeQuery(
          projectId,
          categoricalQuery,
          "v2",
          false,
          executionOptions,
        ),
  ]);

  const merged = [
    ...numericResults.map((r) => ({
      scoreName: String(r.name),
      countScoreId: Number(r.sum_count ?? 0),
      avgValue: Number(r.avg_value ?? 0),
      scoreSource: String(r.source),
      scoreDataType: String(r.dataType),
    })),
    ...categoricalResults.map((r) => ({
      scoreName: String(r.name),
      countScoreId: Number(r.sum_count ?? 0),
      avgValue: 0,
      scoreSource: String(r.source),
      scoreDataType: String(r.dataType),
    })),
  ].sort((a, b) => b.countScoreId - a.countScoreId);

  return merged as DatabaseRow[];
}
