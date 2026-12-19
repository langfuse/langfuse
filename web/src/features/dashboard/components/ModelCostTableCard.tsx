import { useState } from "react";
import {
  DataCard,
  type DataCardActions,
} from "@/src/components/design-system/DataCard/DataCard";
import { type FilterState, getGenerationLikeTypes } from "@langfuse/shared";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

import { dashboardQuery, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";
import DocPopup from "@/src/components/layouts/doc-popup";

export const ModelCostTableCard = ({
  actions,
  fillHeight = false,
  projectId,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
  isLoading = false,
  metricsVersion,
  schedulerId,
}: {
  actions?: DataCardActions;
  /** When true, the card fills the grid cell height (home preset `h-full` layout). */
  fillHeight?: boolean;
  projectId: string;
  globalFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
}) => {
  const modelCostQuery = dashboardQuery(metricsVersion, "observations", {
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
    chartConfig: { type: "table", row_limit: 20 },
  });

  const [retryCount, setRetryCount] = useState(0);

  const metrics = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: modelCostQuery,
      version: metricsVersion,
    },
    {
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      meta: { silentAllErrors: true },
      refreshKey: retryCount,
      queryId: `${schedulerId ?? "home:model-costs"}:metrics`,
      enabled: !isLoading,
    },
  );

  const totalTokenCost = metrics.data?.reduce(
    (acc, curr) =>
      acc + (curr.sum_totalCost ? (curr.sum_totalCost as number) : 0),
    0,
  );

  const metricsData = metrics.data
    ? metrics.data
        .filter((item) => item.providedModelName !== null)
        .map((item) => ({
          id: String(item.providedModelName),
          cells: [
            {
              columnId: "model",
              value: String(item.providedModelName),
              title: String(item.providedModelName),
              truncateAt: 30,
            },
            {
              columnId: "tokens",
              value: item.sum_totalTokens
                ? formatNumber(item.sum_totalTokens as number, {
                    notation: "compact",
                  })
                : "0",
            },
            {
              columnId: "cost",
              value: item.sum_totalCost
                ? formatUsd(item.sum_totalCost as number, { style: "adaptive" })
                : "$0",
            },
          ],
        }))
    : [];

  return (
    <div className={fillHeight ? "h-full" : "min-h-full"}>
      <DocPopup
        description="Calculated multiplying the number of tokens with cost per token for each model."
        href="https://langfuse.com/docs/model-usage-and-cost"
      >
        {({ getTriggerProps }) => (
          <DataCard
            actions={actions}
            title="Model costs"
            content={(() => {
              const columns = [
                { id: "model", label: "Model" },
                { id: "tokens", label: "Tokens", align: "right" as const },
                { id: "cost", label: "USD", align: "right" as const },
              ];
              if (isLoading || metrics.isPending)
                return {
                  type: "loading",
                  skeleton: "table",
                  columns,
                  collapse: { collapsed: 5, expanded: 20 },
                  progress: { type: "spinner" },
                };
              if (metrics.isError && !metrics.data)
                return {
                  type: "error",
                  title: "Couldn't load model costs",
                  message: formatDashboardQueryError(
                    metrics.errorCause ?? metrics.error,
                  ),
                  onRetry: () => setRetryCount((c) => c + 1),
                };
              if (metricsData.length === 0) return { type: "empty" };
              return {
                type: "table",
                columns,
                rows: metricsData,
                collapse: { collapsed: 5, expanded: 20 },
              };
            })()}
            metric={{
              value: formatUsd(totalTokenCost, { style: "adaptive" }),
              description: "Total cost",
              documentation: getTriggerProps(),
            }}
          />
        )}
      </DocPopup>
    </div>
  );
};
