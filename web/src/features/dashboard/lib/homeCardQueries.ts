import { type FilterState, getGenerationLikeTypes } from "@langfuse/shared";
import { dashboardQuery, type ViewVersion } from "@langfuse/shared/query";

import {
  createTracesTimeFilter,
  traceViewQuery,
} from "@/src/features/dashboard/lib/dashboard-utils";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { type RouterInputs } from "@/src/utils/api";

// The queries behind Home's traces, model cost and scores cards. Every card
// that shows one of them builds it here, so they share a cache entry.

/** Rows fetched for a card's top list. */
export const HOME_CARD_ROW_LIMIT = 20;

type HomeCardScope = {
  metricsVersion: ViewVersion;
  globalFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
};

/** Result fields of the trace queries, which differ by metrics version. */
export function homeTraceFields(metricsVersion: ViewVersion) {
  return metricsVersion === "v2"
    ? ({ name: "traceName", count: "uniq_traceId" } as const)
    : ({ name: "name", count: "count_count" } as const);
}

export function homeTotalTracesQuery({
  metricsVersion,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
}: HomeCardScope) {
  return traceViewQuery({
    metricsVersion,
    globalFilterState,
    query: {
      dimensions: [],
      timeDimension: null,
      fromTimestamp: fromTimestamp.toISOString(),
      toTimestamp: toTimestamp.toISOString(),
      orderBy: null,
    },
  });
}

export function homeTracesByNameQuery({
  metricsVersion,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
}: HomeCardScope) {
  return traceViewQuery({
    metricsVersion,
    globalFilterState,
    groupedByName: true,
    query: {
      dimensions: [],
      timeDimension: null,
      fromTimestamp: fromTimestamp.toISOString(),
      toTimestamp: toTimestamp.toISOString(),
      orderBy: [
        { field: homeTraceFields(metricsVersion).count, direction: "desc" },
      ],
      chartConfig: { type: "table", row_limit: HOME_CARD_ROW_LIMIT },
    },
  });
}

export function homeModelCostQuery({
  metricsVersion,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
}: HomeCardScope) {
  return dashboardQuery(metricsVersion, "observations", {
    dimensions: [{ field: "providedModelName" }],
    metrics: [
      { measure: "totalCost", aggregation: "sum" },
      { measure: "totalTokens", aggregation: "sum" },
    ],
    filters: [
      ...mapLegacyUiTableFilterToView("observations", globalFilterState),
      {
        column: "type",
        operator: "any of",
        value: getGenerationLikeTypes(),
        type: "stringOptions",
      },
    ],
    timeDimension: null,
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: [{ field: "sum_totalCost", direction: "desc" }],
    chartConfig: { type: "table", row_limit: HOME_CARD_ROW_LIMIT },
  });
}

/** `filterState` with the time range as the `startTime` filters the scores query reads it from. */
export function withHomeTimeFilter(
  filterState: FilterState,
  { from, to }: { from: Date; to: Date },
): FilterState {
  return [
    ...filterState,
    { type: "datetime", column: "startTime", operator: ">", value: from },
    { type: "datetime", column: "startTime", operator: "<", value: to },
  ];
}

/** `filterState` carries the time range, see `withHomeTimeFilter`. */
export function homeScoresInput({
  projectId,
  metricsVersion,
  filterState,
}: {
  projectId: string;
  metricsVersion: ViewVersion;
  filterState: FilterState;
}): RouterInputs["dashboard"]["chart"] {
  return {
    projectId,
    from: "traces_scores",
    select: [
      { column: "scoreName" },
      { column: "scoreId", agg: "COUNT" },
      { column: "value", agg: "AVG" },
      { column: "scoreSource" },
      { column: "scoreDataType" },
    ],
    filter: createTracesTimeFilter(filterState, "scoreTimestamp"),
    groupBy: [
      { type: "string", column: "scoreName" },
      { type: "string", column: "scoreSource" },
      { type: "string", column: "scoreDataType" },
    ],
    orderBy: [{ column: "scoreId", direction: "DESC", agg: "COUNT" }],
    queryName: "score-aggregate",
    version: metricsVersion,
  };
}
