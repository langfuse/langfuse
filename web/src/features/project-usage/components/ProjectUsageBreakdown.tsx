import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { type CellContext, type ColumnDef } from "@tanstack/react-table";
import { ArrowUpRight } from "@langfuse/icons";
import {
  encodeFiltersGeneric,
  rangeToString,
  type FilterState,
} from "@langfuse/shared";

import { Card } from "@/src/components/ui/card";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Progress } from "@/src/components/design-system/Progress/Progress";
import { Table } from "@/src/components/design-system/table/Table";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import {
  VisualizationFrame,
  type Visualization,
} from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { TimeRangePicker } from "@/src/components/date-picker";
import { useVerticalBarChartTimeSeries } from "@/src/features/widgets/chart-library/useVerticalBarChartTimeSeries";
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
type BreakdownItem = ProjectBreakdown["byObservationName"][number];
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

const REDUCE_BILLABLE_UNITS_DOCS_URL =
  "https://langfuse.com/faq/all/unwanted-http-database-spans#reduce-billable-units";

const parseInitialTimeRange = (
  query: Record<string, string | string[] | undefined>,
): TimeRange | null => {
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
  return null;
};

const formatUnits = (value: number) =>
  formatNumber(value, { minimumFractionDigits: 0, maximumFractionDigits: 0 });

const formatSharePercent = (share: number) => {
  const pct = share * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  return `${pct.toFixed(1)}%`;
};

const buildObservationsFilterHref = ({
  projectId,
  column,
  value,
  range,
}: {
  projectId: string;
  column: "name" | "instrumentationScope";
  value: string;
  range: { from: Date; to: Date } | undefined;
}): string => {
  const filters: FilterState = [
    {
      column,
      type: "stringOptions",
      operator: "any of",
      value: [value],
    },
  ];
  const params = new URLSearchParams();
  params.set("filter", encodeFiltersGeneric(filters));
  if (range) {
    params.set("dateRange", rangeToString(range));
  }
  return `/project/${projectId}/observations?${params.toString()}`;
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

const buildBreakdownColumns = ({
  showCategoryBadge,
  getRowHref,
}: {
  showCategoryBadge: boolean;
  getRowHref?: (item: BreakdownItem) => string | null;
}): ColumnDef<BreakdownItem>[] => [
  {
    id: "name",
    header: "Name",
    sensitive: true,
    cell: ({ row }) => {
      const { label } = row.original;
      const href = getRowHref?.(row.original) ?? null;
      if (!href) {
        return (
          <span className="truncate font-mono text-xs" title={label}>
            {label}
          </span>
        );
      }
      return (
        <Link
          href={href}
          className="inline-flex max-w-full min-w-0 items-center gap-1 font-mono text-xs hover:underline"
        >
          <span className="truncate" title={label}>
            {label}
          </span>
          <span className="text-muted-foreground shrink-0">
            <ArrowUpRight size="sm" aria-hidden />
          </span>
        </Link>
      );
    },
  },
  ...(showCategoryBadge
    ? [
        {
          id: "type",
          header: "Type",
          size: 120,
          cell: ({ row }: CellContext<BreakdownItem, unknown>) =>
            row.original.category ? (
              <Tag text={row.original.category.toLowerCase()} />
            ) : null,
        },
      ]
    : []),
  {
    id: "units",
    header: "Units",
    size: 96,
    headerClassName: "text-right",
    cellClassName: "text-right font-mono tabular-nums",
    cell: ({ row }) => formatUnits(row.original.count),
  },
  {
    id: "share",
    header: "Share of total",
    size: 180,
    cell: ({ row }) => (
      <div className="flex w-full items-center gap-2">
        <div className="w-20 shrink-0">
          <Progress
            value={Math.min(100, Math.max(0, row.original.share * 100))}
          />
        </div>
        <span className="text-muted-foreground w-11 text-right font-mono text-xs tabular-nums">
          {formatSharePercent(row.original.share)}
        </span>
      </div>
    ),
  },
];

function BreakdownTableCard({
  title,
  description,
  emptyLabel,
  items,
  isLoading,
  showCategoryBadge = false,
  getRowHref,
}: {
  title: string;
  description: string;
  emptyLabel: string;
  items: BreakdownItem[];
  isLoading: boolean;
  showCategoryBadge?: boolean;
  getRowHref?: (item: BreakdownItem) => string | null;
}) {
  return (
    <Card className="flex min-w-0 flex-col gap-3 p-4">
      <div>
        <h4 className="text-sm font-bold">{title}</h4>
        <p className="text-muted-foreground text-xs">{description}</p>
      </div>
      <Table
        tableName={title}
        columns={buildBreakdownColumns({ showCategoryBadge, getRowHref })}
        data={
          isLoading ? { status: "loading" } : { status: "success", data: items }
        }
        noResultsMessage={emptyLabel}
        loadingRowCount={4}
      />
    </Card>
  );
}

export const ProjectUsageBreakdown = ({ projectId }: { projectId: string }) => {
  const router = useRouter();
  const [selectedTimeRange, setSelectedTimeRange] = useState<TimeRange | null>(
    () => parseInitialTimeRange(router.query),
  );

  const selectedAbsoluteRange = useMemo(
    () =>
      selectedTimeRange ? toAbsoluteTimeRange(selectedTimeRange) : undefined,
    [selectedTimeRange],
  );

  const breakdown = api.projectUsage.breakdown.useQuery(
    {
      projectId,
      ...(selectedAbsoluteRange
        ? {
            from: selectedAbsoluteRange.from,
            to: selectedAbsoluteRange.to,
          }
        : {}),
    },
    {
      trpc: { context: { skipBatch: true } },
    },
  );

  const effectiveAbsoluteRange = useMemo(() => {
    if (selectedAbsoluteRange) return selectedAbsoluteRange;
    if (breakdown.data) {
      return {
        from: new Date(breakdown.data.from),
        to: new Date(breakdown.data.to),
      };
    }
    return undefined;
  }, [selectedAbsoluteRange, breakdown.data]);

  const pickerTimeRange: TimeRange = useMemo(() => {
    if (selectedTimeRange) return selectedTimeRange;
    if (breakdown.data) {
      return {
        from: new Date(breakdown.data.from),
        to: new Date(breakdown.data.to),
      };
    }
    return { range: "last30Days" };
  }, [selectedTimeRange, breakdown.data]);

  const chart = useMemo(
    () => (breakdown.data ? toStackedChartData(breakdown.data) : null),
    [breakdown.data],
  );

  const prepared = useVerticalBarChartTimeSeries({
    data: !breakdown.isError ? (chart?.data ?? []) : [],
    config: chart?.config,
    legendPosition: "below",
    legendSummary: "sum",
    legendInteraction: "toggle",
  });

  const chartContent: Visualization = (() => {
    if (breakdown.isError)
      return { type: "error", message: "Failed to load usage breakdown" };
    if (chart && chart.stackTotal > 0) return prepared.visualization;
    if (breakdown.isLoading)
      return { type: "loading", progress: { type: "spinner" } };
    return { type: "empty" };
  })();

  const data = breakdown.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold">Project usage breakdown</h3>
          <p className="text-muted-foreground text-sm">
            See where billable units come from across traces, observations,
            scores, and facet results.{" "}
            <InlineButton
              href={REDUCE_BILLABLE_UNITS_DOCS_URL}
              text="Learn how to reduce billable units"
            />
            .
          </p>
        </div>
        <TimeRangePicker
          timeRange={pickerTimeRange}
          onTimeRangeChange={setSelectedTimeRange}
          timeRangePresets={TIME_RANGE_PRESETS}
          maxRangeMs={USAGE_BREAKDOWN_MAX_RANGE_MS}
        />
      </div>

      {breakdown.isError && (
        <Banner variant="error" title="Could not load usage breakdown">
          {breakdown.error.message}
        </Banner>
      )}

      {/* Stacked time-series of ALL billable unit types */}
      <Card className="flex flex-col gap-3 p-4">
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
        <div className="h-72">
          <VisualizationFrame content={chartContent} />
        </div>
        {data?.usageRecordedFrom &&
          effectiveAbsoluteRange &&
          effectiveAbsoluteRange.from < new Date(data.usageRecordedFrom) && (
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

      {/* Drill-down tables: Top 20 observation names and instrumentation scopes */}
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
        <BreakdownTableCard
          title="Top 20 observation names"
          description="Highest-volume observation names in this project. Click a name to inspect matching observations."
          emptyLabel="No observations recorded in this time range."
          items={data?.byObservationName ?? []}
          isLoading={breakdown.isLoading}
          showCategoryBadge
          getRowHref={(item) => {
            const rawName = item.key.slice(item.key.indexOf(":") + 1);
            return rawName.trim()
              ? buildObservationsFilterHref({
                  projectId,
                  column: "name",
                  value: rawName,
                  range: effectiveAbsoluteRange,
                })
              : null;
          }}
        />

        <BreakdownTableCard
          title="Top 20 instrumentation scopes"
          description="Observation counts per instrumentation scope, the SDK or integration that emitted them. Click a named scope to inspect matching observations."
          emptyLabel="No instrumentation scopes recorded in this time range."
          items={data?.byInstrumentationScope ?? []}
          isLoading={breakdown.isLoading}
          getRowHref={(item) =>
            item.key.trim()
              ? buildObservationsFilterHref({
                  projectId,
                  column: "instrumentationScope",
                  value: item.key,
                  range: effectiveAbsoluteRange,
                })
              : null
          }
        />
      </div>
    </div>
  );
};
