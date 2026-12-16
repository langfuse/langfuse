import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { DownloadIcon } from "@langfuse/icons";

import { Card } from "@/src/components/ui/card";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Progress } from "@/src/components/design-system/Progress/Progress";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  VisualizationFrame,
  type Visualization,
} from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { TimeRangePicker } from "@/src/components/date-picker";
import { downloadChartDataCsv } from "@/src/features/widgets/chart-library/downloadChartDataCsv";
import { useVerticalBarChartTimeSeries } from "@/src/features/widgets/chart-library/useVerticalBarChartTimeSeries";
import { DEFAULT_MAX_RENDERED_SERIES } from "@/src/features/widgets/chart-library/prepareVisibleSeries";
import {
  useLargeDatasetGuard,
  LARGE_DATASET_CONFIRMATION,
} from "@/src/features/widgets/chart-library/useLargeDatasetGuard";
import type { DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { USAGE_BREAKDOWN_MAX_RANGE_MS } from "@/src/features/organization-usage/constants/usageBreakdown";
import { api } from "@/src/utils/api";
import { formatLocalIsoDate } from "@/src/utils/dates";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import {
  toAbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import type { RouterOutput } from "@/src/utils/types";

type ProjectBreakdown = RouterOutput["projectUsage"]["breakdown"];
type BreakdownItem = ProjectBreakdown["byType"][number];
type UnitType = ProjectBreakdown["timeSeries"]["rows"][number]["unitType"];

const TIME_RANGE_PRESETS = [
  "last1Day",
  "last7Days",
  "last30Days",
  "last90Days",
  "last1Year",
] as const;

const UNIT_TYPE_ORDER: readonly UnitType[] = [
  "observation",
  "trace",
  "score",
  "topic_facet_summary",
];

const UNIT_TYPE_LABELS: Record<UnitType, string> = {
  trace: "Traces",
  observation: "Observations",
  score: "Scores",
  topic_facet_summary: "Facet results",
};

const GRANULARITY_LABELS: Record<
  ProjectBreakdown["timeSeries"]["granularity"],
  string
> = {
  hour: "hourly",
  day: "daily",
  week: "weekly",
  month: "monthly",
};

const parseInitialTimeRange = (
  query: Record<string, string | string[] | undefined>,
): TimeRange => {
  const rawFrom = typeof query.from === "string" ? query.from : undefined;
  const rawTo = typeof query.to === "string" ? query.to : undefined;
  if (rawFrom && rawTo) {
    const from = new Date(rawFrom);
    const to = new Date(rawTo);
    const spanMs = to.getTime() - from.getTime();
    if (
      !Number.isNaN(from.getTime()) &&
      !Number.isNaN(to.getTime()) &&
      spanMs > 0 &&
      spanMs <= USAGE_BREAKDOWN_MAX_RANGE_MS
    ) {
      return { from, to };
    }
  }
  return { range: "last30Days" };
};

const formatUnits = (value: number) =>
  formatNumber(value, { minimumFractionDigits: 0, maximumFractionDigits: 0 });

const formatSharePercent = (share: number) => {
  const pct = share * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  return `${pct.toFixed(1)}%`;
};

const toStackedChartData = (breakdown: ProjectBreakdown) => {
  const counts = new Map<string, Map<UnitType, number>>();
  const totalsByType = new Map<UnitType, number>(
    UNIT_TYPE_ORDER.map((type) => [type, 0]),
  );

  for (const row of breakdown.timeSeries.rows) {
    totalsByType.set(
      row.unitType,
      (totalsByType.get(row.unitType) ?? 0) + row.count,
    );
    const byType = counts.get(row.bucket) ?? new Map<UnitType, number>();
    byType.set(row.unitType, (byType.get(row.unitType) ?? 0) + row.count);
    counts.set(row.bucket, byType);
  }

  // Always include all four billable unit types (traces, observations, scores,
  // facet results) in one stacked chart, ordered by volume with ties keeping
  // the canonical order.
  const seriesOrder = [...UNIT_TYPE_ORDER].sort(
    (a, b) => (totalsByType.get(b) ?? 0) - (totalsByType.get(a) ?? 0),
  );

  const data: DataPoint[] = breakdown.timeSeries.buckets.flatMap((bucket) =>
    seriesOrder.map((unitType) => ({
      time_dimension: bucket,
      dimension: unitType,
      metric: counts.get(bucket)?.get(unitType) ?? 0,
    })),
  );

  const config = Object.fromEntries(
    seriesOrder.map((unitType) => [
      unitType,
      {
        theme: { light: "hsl(var(--chart-1))", dark: "hsl(var(--chart-1))" },
        label: UNIT_TYPE_LABELS[unitType],
      },
    ]),
  );

  const stackTotal = [...totalsByType.values()].reduce((sum, n) => sum + n, 0);

  return { data, config, stackTotal };
};

const toCsvRows = (breakdown: ProjectBreakdown) => {
  const rows: Array<{
    dimension: string;
    key: string;
    label: string;
    category: string;
    current_units: number;
    previous_units: number;
    share_percent: string;
    trend_percent: string;
  }> = [];

  const pushItems = (dimension: string, items: BreakdownItem[]) => {
    for (const item of items) {
      rows.push({
        dimension,
        key: item.key,
        label: item.label,
        category: item.category ?? "",
        current_units: item.currentCount,
        previous_units: item.previousCount,
        share_percent: (item.share * 100).toFixed(2),
        trend_percent:
          item.trendPercent === null ? "" : item.trendPercent.toFixed(2),
      });
    }
  };

  pushItems("type", breakdown.byType);
  pushItems("environment", breakdown.byEnvironment);
  pushItems("observation_name", breakdown.byObservationName.items);
  return rows;
};

const getTrendStatus = (rounded: number): "default" | "warning" | "error" => {
  if (rounded >= 25) return "error";
  if (rounded > 0) return "warning";
  return "default";
};

function TrendBadge({
  currentCount,
  previousCount,
  trendPercent,
}: {
  currentCount: number;
  previousCount: number;
  trendPercent: number | null;
}) {
  if (trendPercent === null) {
    if (currentCount > 0) {
      return <Tag text="New" status="warning" />;
    }
    return <span className="text-muted-foreground font-mono text-xs">—</span>;
  }

  const rounded = Math.round(trendPercent * 10) / 10;
  if (rounded === 0) {
    return (
      <span className="text-muted-foreground font-mono text-xs">0.0%</span>
    );
  }

  const sign = rounded > 0 ? "+" : "";
  const formatted = `${sign}${rounded.toFixed(1)}%`;
  const status = getTrendStatus(rounded);

  return (
    <Tooltip
      label={`Previous period: ${formatUnits(previousCount)} units (${sign}${formatUnits(currentCount - previousCount)})`}
    >
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} className="inline-flex">
          <Tag text={formatted} status={status} />
        </span>
      )}
    </Tooltip>
  );
}

function BreakdownTableCard({
  title,
  description,
  emptyLabel,
  items,
  isLoading,
  showCategoryBadge = false,
  footer,
}: {
  title: string;
  description: string;
  emptyLabel: string;
  items: BreakdownItem[];
  isLoading: boolean;
  showCategoryBadge?: boolean;
  footer?: React.ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold">{title}</h4>
          <p className="text-muted-foreground text-xs">{description}</p>
        </div>
      </div>

      {isLoading && (
        <div className="flex flex-col gap-2 py-2">
          <SkeletonText length={28} />
          <SkeletonText length={24} />
          <SkeletonText length={20} />
          <SkeletonText length={16} />
        </div>
      )}

      {!isLoading && items.length === 0 && (
        <p className="text-muted-foreground py-6 text-center text-sm">
          {emptyLabel}
        </p>
      )}

      {!isLoading && items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-muted-foreground border-b text-xs">
                <th className="pr-3 pb-2 font-normal">Name</th>
                {showCategoryBadge && (
                  <th className="px-3 pb-2 font-normal">Type</th>
                )}
                <th className="px-3 pb-2 text-right font-normal">Units</th>
                <th className="w-40 px-3 pb-2 font-normal">Share of total</th>
                <th className="pb-2 pl-3 text-right font-normal">
                  vs prev period
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => (
                <tr key={item.key} className="hover:bg-muted/40">
                  <td
                    className="max-w-xs truncate py-2 pr-3 font-mono text-xs"
                    title={item.label}
                  >
                    {item.label}
                  </td>
                  {showCategoryBadge && (
                    <td className="px-3 py-2">
                      {item.category ? (
                        <Tag text={item.category.toLowerCase()} />
                      ) : null}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                    {formatUnits(item.currentCount)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="w-20 shrink-0">
                        <Progress
                          value={Math.min(100, Math.max(0, item.share * 100))}
                        />
                      </div>
                      <span className="text-muted-foreground w-11 text-right font-mono text-xs tabular-nums">
                        {formatSharePercent(item.share)}
                      </span>
                    </div>
                  </td>
                  <td className="py-2 pl-3 text-right">
                    <TrendBadge
                      currentCount={item.currentCount}
                      previousCount={item.previousCount}
                      trendPercent={item.trendPercent}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {footer}
    </Card>
  );
}

export const ProjectUsageBreakdown = ({ projectId }: { projectId: string }) => {
  const router = useRouter();
  const [timeRange, setTimeRange] = useState<TimeRange>(() =>
    parseInitialTimeRange(router.query),
  );

  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange),
    [timeRange],
  );

  const breakdown = api.projectUsage.breakdown.useQuery(
    {
      projectId,
      from: absoluteTimeRange?.from ?? new Date(),
      to: absoluteTimeRange?.to ?? new Date(),
      topNamesLimit: 20,
    },
    {
      enabled: Boolean(absoluteTimeRange),
      trpc: { context: { skipBatch: true } },
    },
  );

  const chart = useMemo(
    () => (breakdown.data ? toStackedChartData(breakdown.data) : null),
    [breakdown.data],
  );

  const { shouldWarn, proceed } = useLargeDatasetGuard(
    breakdown.data
      ? breakdown.data.timeSeries.buckets.length *
          Math.min(
            Object.keys(chart?.config ?? {}).length,
            DEFAULT_MAX_RENDERED_SERIES,
          )
      : 0,
    false,
  );

  const prepared = useVerticalBarChartTimeSeries({
    data: !breakdown.isError && !shouldWarn ? (chart?.data ?? []) : [],
    config: chart?.config,
    legendPosition: "below",
    legendSummary: "sum",
    legendInteraction: "toggle",
  });

  const chartContent: Visualization = (() => {
    if (breakdown.isError)
      return { type: "error", message: "Failed to load usage breakdown" };
    if (chart && chart.stackTotal > 0) {
      if (shouldWarn)
        return { ...LARGE_DATASET_CONFIRMATION, onConfirm: proceed };
      return prepared.visualization;
    }
    if (breakdown.isLoading)
      return { type: "loading", progress: { type: "spinner" } };
    return { type: "empty" };
  })();

  const data = breakdown.data;
  const topType = data?.byType[0];
  const topObsName = data?.byObservationName.items[0];
  const topNamesShareSum = data
    ? data.byObservationName.items.reduce((sum, item) => sum + item.share, 0)
    : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold">Project usage breakdown</h3>
          <p className="text-muted-foreground text-sm">
            See where billable units come from across traces, observations,
            scores, and facet results.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TimeRangePicker
            timeRange={timeRange}
            onTimeRangeChange={setTimeRange}
            timeRangePresets={TIME_RANGE_PRESETS}
            maxRangeMs={USAGE_BREAKDOWN_MAX_RANGE_MS}
          />
          <Tooltip label="Download breakdown as CSV">
            {({ getTriggerProps }) => (
              <IconButton
                {...getTriggerProps()}
                icon={DownloadIcon}
                label="Download project usage breakdown as CSV"
                variant="outline"
                disabled={!data || data.total.currentCount === 0}
                onClick={() => {
                  if (!data || !absoluteTimeRange) return;
                  const day = (d: Date) => d.toISOString().slice(0, 10);
                  downloadChartDataCsv(
                    toCsvRows(data),
                    `project-usage-breakdown-${day(absoluteTimeRange.from)}-to-${day(absoluteTimeRange.to)}`,
                  );
                }}
              />
            )}
          </Tooltip>
        </div>
      </div>

      {breakdown.isError && (
        <Banner variant="error" title="Could not load usage breakdown">
          {breakdown.error.message}
        </Banner>
      )}

      {/* Summary KPI strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="flex flex-col gap-1 p-4">
          <div className="text-muted-foreground flex items-center gap-1 text-xs">
            <span>Total billable units</span>
            <InfoHint
              label="How billable units are counted"
              content="Billable units count each trace, observation, score, and facet result ingested in the selected window, matching the Usage & Billing dashboard."
            />
          </div>
          {breakdown.isLoading ? (
            <SkeletonText length={12} />
          ) : (
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xl font-bold tabular-nums">
                {formatUnits(data?.total.currentCount ?? 0)}
              </span>
              {data && (
                <TrendBadge
                  currentCount={data.total.currentCount}
                  previousCount={data.total.previousCount}
                  trendPercent={data.total.trendPercent}
                />
              )}
            </div>
          )}
          <span className="text-muted-foreground text-xs">
            {data
              ? `vs ${formatUnits(data.total.previousCount)} in previous period`
              : "Comparing against previous period"}
          </span>
        </Card>

        <Card className="flex flex-col gap-1 p-4">
          <span className="text-muted-foreground text-xs">Top unit type</span>
          {breakdown.isLoading && <SkeletonText length={14} />}
          {!breakdown.isLoading && topType && (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className="truncate text-base font-bold"
                  title={topType.label}
                >
                  {topType.label}
                </span>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {formatSharePercent(topType.share)}
                </span>
              </div>
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                {formatUnits(topType.currentCount)} units
              </span>
            </>
          )}
          {!breakdown.isLoading && !topType && (
            <span className="text-muted-foreground text-sm">No usage yet</span>
          )}
        </Card>

        <Card className="flex flex-col gap-1 p-4">
          <span className="text-muted-foreground text-xs">
            Top observation name
          </span>
          {breakdown.isLoading && <SkeletonText length={16} />}
          {!breakdown.isLoading && topObsName && (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className="truncate font-mono text-sm font-bold"
                  title={topObsName.label}
                >
                  {topObsName.label}
                </span>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {formatSharePercent(topObsName.share)}
                </span>
              </div>
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                {formatUnits(topObsName.currentCount)} units
              </span>
            </>
          )}
          {!breakdown.isLoading && !topObsName && (
            <span className="text-muted-foreground text-sm">
              No observations yet
            </span>
          )}
        </Card>
      </div>

      {/* Stacked time-series of ALL billable unit types */}
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold">
              Billable units over time by unit type
            </h4>
            <p className="text-muted-foreground text-xs">
              {chart && data
                ? `${formatUnits(chart.stackTotal)} total billable units across traces, observations, scores, and facet results · ${GRANULARITY_LABELS[data.timeSeries.granularity]} buckets (UTC)`
                : "Traces, observations, scores, and facet results"}
            </p>
          </div>
        </div>
        <div className="h-72">
          <VisualizationFrame content={chartContent} />
        </div>
        {data?.usageRecordedFrom &&
          absoluteTimeRange &&
          new Date(data.previousFrom) < new Date(data.usageRecordedFrom) && (
            <p className="text-muted-foreground text-xs">
              Usage ledger started recording on{" "}
              {formatLocalIsoDate(
                new Date(data.usageRecordedFrom),
                true,
                "day",
              )}{" "}
              (UTC). Earlier periods show no usage.
            </p>
          )}
      </Card>

      {/* Drill-down tables: Type and Environment side by side */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <BreakdownTableCard
          title="By event and observation type"
          description="Billable units split by trace, score, facet result, and observation sub-type (span, generation, event, etc.)."
          emptyLabel="No billable units in this time range."
          items={data?.byType ?? []}
          isLoading={breakdown.isLoading}
        />

        <BreakdownTableCard
          title="By environment"
          description="Billable units grouped by environment tag."
          emptyLabel="No environments recorded in this time range."
          items={data?.byEnvironment ?? []}
          isLoading={breakdown.isLoading}
        />
      </div>

      {/* Drill-down table: Top N observation names */}
      <BreakdownTableCard
        title={`Top ${data?.byObservationName.limit ?? 20} observation names`}
        description="Highest-volume observation names in this project, ordered by current period units, so you can identify noisy spans or generations to filter or sample."
        emptyLabel="No observations recorded in this time range."
        items={data?.byObservationName.items ?? []}
        isLoading={breakdown.isLoading}
        showCategoryBadge
        footer={
          data && data.byObservationName.items.length > 0 ? (
            <p className="text-muted-foreground text-xs">
              Top {data.byObservationName.items.length} observation names
              account for {formatSharePercent(topNamesShareSum)} of total
              billable units (
              {formatUnits(data.byObservationName.totalObservations)} total
              observations in period).
            </p>
          ) : null
        }
      />

      {data?.source === "ledger" && (
        <p className="text-muted-foreground text-xs">
          Total billable units, the stacked time-series, and environment counts
          read from the append-only billing ledger (by ingestion time).
          Observation sub-types and top observation names are attributed from
          events (by start time), so minor differences may appear for retained
          or backdated observations.
        </p>
      )}
    </div>
  );
};
