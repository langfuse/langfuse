import { api } from "@/src/utils/api";
import {
  type ScoreSourceType,
  type FilterState,
  type ScoreDataTypeType,
} from "@langfuse/shared";
import { type ViewVersion } from "@langfuse/shared/query";
import { createTracesTimeFilter } from "@/src/features/dashboard/lib/dashboard-utils";
import React from "react";
import { useHistogramChart } from "@/src/features/widgets/chart-library/useHistogramChart";
import { DataCard } from "@/src/components/design-system/DataCard/DataCard";
import {
  useLargeDatasetGuard,
  LARGE_DATASET_CONFIRMATION,
} from "@/src/features/widgets/chart-library/useLargeDatasetGuard";
import { scoreHistogramToDataPoints } from "@/src/features/dashboard/lib/chart-data-adapters";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";

export function NumericScoreHistogramCard(props: {
  projectId: string;
  name: string;
  source: ScoreSourceType;
  dataType: Extract<ScoreDataTypeType, "NUMERIC" | "BOOLEAN">;
  globalFilterState: FilterState;
  metricsVersion: ViewVersion;
}) {
  const version = props.metricsVersion;
  const histogram = api.dashboard.scoreHistogram.useQuery(
    {
      projectId: props.projectId,
      version,
      from: "traces_scores",
      select: [{ column: "value" }],
      filter: [
        ...createTracesTimeFilter(props.globalFilterState, "scoreTimestamp"),
        {
          type: "string",
          column: "scoreName",
          value: props.name,
          operator: "=",
        },
        {
          type: "string",
          column: "scoreSource",
          value: props.source,
          operator: "=",
        },
        {
          type: "string",
          column: "scoreDataType",
          value: props.dataType,
          operator: "=",
        },
      ],
      // v1 fetches raw values client-side (capped at 10k rows).
      // v2 aggregates server-side via histogram() — limit is unused.
      ...(version === "v1" ? { limit: 10000 } : {}),
    },
    {
      meta: { silentAllErrors: true },
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  const { chartData, chartLabels } = histogram.data
    ? histogram.data
    : { chartData: [], chartLabels: [] };
  const { shouldWarn, proceed } = useLargeDatasetGuard(chartData.length, false);
  const hasFatalError = histogram.isError && !histogram.data;
  const prepared = useHistogramChart({
    data:
      !histogram.isLoading && !hasFatalError && !shouldWarn
        ? scoreHistogramToDataPoints(chartData, chartLabels)
        : [],
  });
  const card = {
    title: "Total aggregate scores",
    description:
      version === "v1" ? "Aggregate of up to 10,000 scores" : undefined,
  };

  if (histogram.isLoading)
    return (
      <DataCard
        {...card}
        content={{ type: "loading", progress: { type: "spinner" } }}
      />
    );
  if (hasFatalError)
    return (
      <DataCard
        {...card}
        content={{
          type: "error",
          title: "Couldn't load score histogram",
          message: formatDashboardQueryError(histogram.error),
          onRetry: () => {
            histogram.refetch();
          },
        }}
      />
    );
  if (chartData.length === 0)
    return <DataCard {...card} content={{ type: "empty" }} />;

  if (shouldWarn) {
    return (
      <DataCard
        {...card}
        content={{
          ...LARGE_DATASET_CONFIRMATION,
          onConfirm: proceed,
        }}
      />
    );
  }

  if (prepared.visualization.data.length === 0)
    return <DataCard {...card} content={{ type: "empty" }} />;
  return <DataCard {...card} {...prepared} content={prepared.visualization} />;
}
