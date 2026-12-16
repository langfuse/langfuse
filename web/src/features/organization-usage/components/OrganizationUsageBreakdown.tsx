import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { type ColumnDef } from "@tanstack/react-table";
import { ArrowUpRight, DownloadIcon } from "@langfuse/icons";
import {
  USAGE_BREAKDOWN_PROJECT_PARAM,
  USAGE_BY_PROJECT_SECTION_ID,
} from "@langfuse/shared";

import { Card } from "@/src/components/ui/card";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Progress } from "@/src/components/design-system/Progress/Progress";
import { Table } from "@/src/components/design-system/table/Table";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { TimeRangePicker } from "@/src/components/date-picker";
import { downloadChartDataCsv } from "@/src/features/widgets/chart-library/downloadChartDataCsv";
import { useVerticalBarChartTimeSeries } from "@/src/features/widgets/chart-library/useVerticalBarChartTimeSeries";
import { DEFAULT_MAX_RENDERED_SERIES } from "@/src/features/widgets/chart-library/prepareVisibleSeries";
import {
  VisualizationFrame,
  type Visualization,
} from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import {
  useLargeDatasetGuard,
  LARGE_DATASET_CONFIRMATION,
} from "@/src/features/widgets/chart-library/useLargeDatasetGuard";
import type { DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { USAGE_BREAKDOWN_MAX_RANGE_MS } from "@/src/features/organization-usage/constants/usageBreakdown";
import { useLangfuseV4WriteMode } from "@/src/features/organizations/hooks";
import { api } from "@/src/utils/api";
import { formatLocalIsoDate } from "@/src/utils/dates";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import {
  toAbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import type { RouterOutput } from "@/src/utils/types";

type UsageBreakdown = RouterOutput["organizationUsage"]["breakdown"];
type GroupBy = "project" | "type";

const TIME_RANGE_PRESETS = [
  "last1Day",
  "last7Days",
  "last30Days",
  "last90Days",
  "last1Year",
] as const;

const UNIT_TYPE_LABELS: Record<
  UsageBreakdown["rows"][number]["unitType"],
  string
> = {
  traces: "Traces",
  observations: "Observations",
  scores: "Scores",
  topicFacetSummaries: "Facet results",
};

const GRANULARITY_LABELS: Record<UsageBreakdown["granularity"], string> = {
  hour: "hourly",
  day: "daily",
  week: "weekly",
  month: "monthly",
};

/**
 * Turns the breakdown rows into one series per project or unit type. Every
 * (bucket, series) cell is explicit — a count with no rows is a real `0` — so
 * empty periods keep their slot on the axis. Series are ordered by total,
 * largest first, so the top consumers get the leading palette colors.
 */
const toChartData = (breakdown: UsageBreakdown, groupBy: GroupBy) => {
  const totalsBySeries = new Map<string, number>();
  const counts = new Map<string, Map<string, number>>();

  for (const row of breakdown.rows) {
    const series = groupBy === "project" ? row.projectId : row.unitType;
    totalsBySeries.set(series, (totalsBySeries.get(series) ?? 0) + row.count);
    const bySeries = counts.get(row.bucket) ?? new Map<string, number>();
    bySeries.set(series, (bySeries.get(series) ?? 0) + row.count);
    counts.set(row.bucket, bySeries);
  }

  const seriesOrder = [...totalsBySeries.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([series]) => series);

  const data: DataPoint[] = breakdown.buckets.flatMap((bucket) =>
    seriesOrder.map((series) => ({
      time_dimension: bucket,
      dimension: series,
      metric: counts.get(bucket)?.get(series) ?? 0,
    })),
  );

  const projectNames = new Map(
    breakdown.projects.map((project) => [project.id, project.name]),
  );
  const config = Object.fromEntries(
    seriesOrder.map((series) => [
      series,
      {
        theme: { light: "hsl(var(--chart-1))", dark: "hsl(var(--chart-1))" },
        label:
          groupBy === "project"
            ? (projectNames.get(series) ?? series)
            : UNIT_TYPE_LABELS[series as keyof typeof UNIT_TYPE_LABELS],
      },
    ]),
  );

  const total = [...totalsBySeries.values()].reduce((sum, n) => sum + n, 0);

  return { data, config, total };
};

/**
 * One row per bucket, project and unit type, independent of the chart's
 * grouping, so either view can be rebuilt offline with a pivot. Cells without
 * usage are left out.
 */
const toCsvRows = (breakdown: UsageBreakdown) => {
  const projectNames = new Map(
    breakdown.projects.map((project) => [project.id, project.name]),
  );
  return breakdown.rows
    .map((row) => ({
      bucket_start_utc: row.bucket,
      project_id: row.projectId,
      project_name: projectNames.get(row.projectId) ?? "",
      unit_type: row.unitType,
      units: row.count,
    }))
    .sort(
      (a, b) =>
        a.bucket_start_utc.localeCompare(b.bucket_start_utc) ||
        a.project_name.localeCompare(b.project_name) ||
        a.unit_type.localeCompare(b.unit_type),
    );
};

const formatSharePercent = (share: number) => {
  const pct = share * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  return `${pct.toFixed(1)}%`;
};

type ProjectUsageRow = {
  id: string;
  name: string;
  units: number;
  share: number;
};

const buildProjectUsageColumns = (
  projectLinkQuery: string,
): ColumnDef<ProjectUsageRow>[] => [
  {
    id: "project",
    header: "Project",
    cell: ({ row }) => (
      <Link
        href={`/project/${row.original.id}/settings/usage${projectLinkQuery}`}
        className="truncate hover:underline"
        title={row.original.name}
      >
        {row.original.name}
      </Link>
    ),
  },
  {
    id: "units",
    header: "Units",
    size: 120,
    headerClassName: "text-right",
    cellClassName: "text-right font-mono tabular-nums",
    cell: ({ row }) =>
      formatNumber(row.original.units, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }),
  },
  {
    id: "share",
    header: "Share",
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
  {
    id: "drillDown",
    header: "Drill-down",
    size: 160,
    headerClassName: "text-right",
    cellClassName: "text-right",
    cell: ({ row }) => (
      <Link
        href={`/project/${row.original.id}/settings/usage${projectLinkQuery}`}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
      >
        <span>View breakdown</span>
        <ArrowUpRight size="sm" aria-hidden />
      </Link>
    ),
  },
];

const toCsvFileName = (breakdown: UsageBreakdown, from: Date, to: Date) => {
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return `usage-breakdown-${GRANULARITY_LABELS[breakdown.granularity]}-${day(from)}-to-${day(to)}`;
};

export const OrganizationUsageBreakdown = ({ orgId }: { orgId: string }) => {
  const v4WriteMode = useLangfuseV4WriteMode();
  const canLinkProjectUsage = v4WriteMode !== null && v4WriteMode !== "legacy";
  const router = useRouter();
  const projectQueryParam = router.query[USAGE_BREAKDOWN_PROJECT_PARAM];
  const highlightedProjectId =
    typeof projectQueryParam === "string" ? projectQueryParam : null;
  const sectionRef = useRef<HTMLDivElement>(null);
  const hasScrolledToProject = useRef(false);

  const [selectedTimeRange, setSelectedTimeRange] = useState<TimeRange | null>(
    null,
  );
  const [groupBy, setGroupBy] = useState<GroupBy>("project");

  const selectedAbsoluteRange = useMemo(
    () =>
      selectedTimeRange ? toAbsoluteTimeRange(selectedTimeRange) : undefined,
    [selectedTimeRange],
  );

  const breakdown = api.organizationUsage.breakdown.useQuery(
    selectedAbsoluteRange
      ? {
          orgId,
          from: selectedAbsoluteRange.from,
          to: selectedAbsoluteRange.to,
        }
      : { orgId },
    { trpc: { context: { skipBatch: true } } },
  );

  const absoluteTimeRange = useMemo(() => {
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
    if (absoluteTimeRange) return absoluteTimeRange;
    return { range: "last30Days" };
  }, [selectedTimeRange, absoluteTimeRange]);

  const chart = useMemo(
    () => (breakdown.data ? toChartData(breakdown.data, groupBy) : null),
    [breakdown.data, groupBy],
  );
  const { shouldWarn, proceed } = useLargeDatasetGuard(
    breakdown.data
      ? breakdown.data.buckets.length *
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
  const content: Visualization = (() => {
    if (breakdown.isError)
      return { type: "error", message: "Failed to load usage breakdown" };
    if (chart && chart.total > 0) {
      if (shouldWarn)
        return { ...LARGE_DATASET_CONFIRMATION, onConfirm: proceed };
      return prepared.visualization;
    }
    if (breakdown.isLoading)
      return { type: "loading", progress: { type: "spinner" } };
    return { type: "empty" };
  })();

  const projectTotals = useMemo(() => {
    if (!breakdown.data) return [];
    const totalsByProject = new Map<string, number>();
    for (const row of breakdown.data.rows) {
      totalsByProject.set(
        row.projectId,
        (totalsByProject.get(row.projectId) ?? 0) + row.count,
      );
    }
    const orgTotal = [...totalsByProject.values()].reduce(
      (sum, n) => sum + n,
      0,
    );
    return breakdown.data.projects
      .map((project) => {
        const units = totalsByProject.get(project.id) ?? 0;
        return {
          id: project.id,
          name: project.name,
          units,
          share: orgTotal > 0 ? units / orgTotal : 0,
        };
      })
      .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name));
  }, [breakdown.data]);

  const projectLinkQuery = absoluteTimeRange
    ? `?from=${encodeURIComponent(absoluteTimeRange.from.toISOString())}&to=${encodeURIComponent(absoluteTimeRange.to.toISOString())}`
    : "";

  const projectUsageColumns = buildProjectUsageColumns(projectLinkQuery);

  const projectUsageReady = canLinkProjectUsage && projectTotals.length > 0;
  useEffect(() => {
    if (!highlightedProjectId || !projectUsageReady) return;
    if (hasScrolledToProject.current) return;
    hasScrolledToProject.current = true;
    sectionRef.current?.scrollIntoView({ block: "start" });
  }, [highlightedProjectId, projectUsageReady]);

  return (
    <Card className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold">Usage breakdown</h3>
          <p className="text-muted-foreground text-sm">
            {chart && breakdown.data
              ? `${formatNumber(chart.total, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} units, ${GRANULARITY_LABELS[breakdown.data.granularity]} buckets (UTC)`
              : "Units (traces, observations, scores)"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={groupBy}
            onValueChange={(value) => setGroupBy(value as GroupBy)}
          >
            <Tabs.List variant="inset" size="md" aria-label="Group usage by">
              <Tabs.Trigger value="project" label="By project" />
              <Tabs.Trigger value="type" label="By type" />
            </Tabs.List>
          </Tabs>
          <TimeRangePicker
            timeRange={pickerTimeRange}
            onTimeRangeChange={setSelectedTimeRange}
            timeRangePresets={TIME_RANGE_PRESETS}
            maxRangeMs={USAGE_BREAKDOWN_MAX_RANGE_MS}
          />
          <Tooltip label="Download as CSV">
            {({ getTriggerProps }) => (
              <IconButton
                {...getTriggerProps()}
                icon={DownloadIcon}
                label="Download usage breakdown as CSV"
                variant="outline"
                disabled={!chart || chart.total === 0}
                onClick={() => {
                  if (!breakdown.data || !absoluteTimeRange) return;
                  downloadChartDataCsv(
                    toCsvRows(breakdown.data),
                    toCsvFileName(
                      breakdown.data,
                      absoluteTimeRange.from,
                      absoluteTimeRange.to,
                    ),
                  );
                }}
              />
            )}
          </Tooltip>
        </div>
      </div>
      <div className="h-80">
        <VisualizationFrame content={content} />
      </div>
      {projectUsageReady && (
        <div
          id={USAGE_BY_PROJECT_SECTION_ID}
          ref={sectionRef}
          className="scroll-mt-4 border-t pt-3"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold">Usage by project</h4>
            <span className="text-muted-foreground text-xs">
              Select a project for unit type, observation name, and environment
              breakdown
            </span>
          </div>
          <Table
            tableName="Usage by project"
            columns={projectUsageColumns}
            data={{ status: "success", data: projectTotals }}
            selectedRowId={highlightedProjectId}
            topBorder={false}
          />
        </div>
      )}
      {breakdown.data?.usageRecordedFrom &&
        absoluteTimeRange &&
        absoluteTimeRange.from < new Date(breakdown.data.usageRecordedFrom) && (
          <p className="text-muted-foreground text-xs">
            Usage is recorded from{" "}
            {formatLocalIsoDate(
              new Date(breakdown.data.usageRecordedFrom),
              true,
              "day",
            )}{" "}
            (UTC). Earlier periods show no usage.
          </p>
        )}
    </Card>
  );
};
