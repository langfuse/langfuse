import { type PointerEvent, useId, useMemo } from "react";
import Link from "next/link";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { ChartMarkTooltip } from "@/src/components/design-system/charts/ChartMarkTooltip/ChartMarkTooltip";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { prepareTimeAxis } from "@/src/features/widgets/chart-library/prepareTimeAxis";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { activityTimes, activityValues, agentQuery } from "../lib/agentQueries";
import { useNearViewport } from "../hooks/useNearViewport";
import { type AgentListMeasure } from "../hooks/useAgentListCounts";
import { AgentAvatar } from "./AgentAvatar";

type GalleryItem = { name: string; count: string; href: string };
type GalleryScope = {
  projectId: string;
  range: AbsoluteTimeRange;
  measure: AgentListMeasure;
};
type ItemProps = { item: GalleryItem; scope: GalleryScope };

const LINK =
  "ph-no-capture focus-visible:ring-ring hover:bg-muted/50 rounded-md focus-visible:ring-2 focus-visible:outline-hidden ";

/** The agent's traces or runs per interval, read once the item nears the viewport. */
function useAgentTrend(scope: GalleryScope, name: string) {
  const { ref, visible } = useNearViewport();
  const runs = scope.measure === "runs";
  const query = useScheduledDashboardExecuteQuery(
    {
      projectId: scope.projectId,
      agentScope: runs ? { name, requireRun: true } : { name },
      version: "v2",
      query: agentQuery(scope.range, runs ? "runs" : "traces"),
    },
    {
      queryId: "agents:trend:" + name,
      enabled: visible,
      retry: 1,
      useSSE: true,
    },
  );
  const rows = (query.data ?? []).map((row) => ({
    time_dimension: String(row.time_dimension),
    count_count: Number(row[runs ? "count_count" : "uniq_traceId"] ?? 0),
  }));
  return {
    ref,
    visible,
    values: query.data ? activityValues(rows, scope.range) : null,
  };
}
function useAgentCost(scope: GalleryScope, name: string, enabled: boolean) {
  const cost = useScheduledDashboardExecuteQuery(
    {
      projectId: scope.projectId,
      agentScope: { name },
      version: "v2",
      query: agentQuery(scope.range, "cost"),
    },
    {
      queryId: "agents:cost:" + name,
      enabled,
      staleTime: 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
      useSSE: true,
    },
  );
  const priced = (cost.data ?? []).filter((row) => row.costType === "total");
  if (priced.length === 0) return null;
  return formatUsd(
    priced.reduce((total, row) => total + Number(row.sum_costByType ?? 0), 0),
    { style: "adaptive" },
  );
}
const within = (value: number, a: number, b: number) =>
  Math.min(Math.max(value, Math.min(a, b)), Math.max(a, b));

type TrendValues = { values: number[] | null };

/** The series on a 100 x 32 canvas, with a smoothed path through its points. */
function smoothed(values: number[] | null) {
  const series = values ?? [];
  const maximum = Math.max(1, ...series);
  const level = series.every((value) => value === series[0]);
  const points = series.map((value, index, all) => ({
    x: all.length === 1 ? 50 : (index / (all.length - 1)) * 100,
    y: level && value > 0 ? 16 : 29 - (value / maximum) * 25,
  }));
  // Each step is a curve whose handles stay between its two ends, so the line never overshoots a value.
  const line = points
    .map((point, index) => {
      if (index === 0) return "M" + point.x + "," + point.y;
      const from = points[index - 1] ?? point;
      const before = points[index - 2] ?? from;
      const after = points[index + 1] ?? point;
      return (
        "C" +
        (from.x + (point.x - before.x) / 6) +
        "," +
        within(from.y + (point.y - before.y) / 6, from.y, point.y) +
        " " +
        (point.x - (after.x - from.x) / 6) +
        "," +
        within(point.y - (after.y - from.y) / 6, from.y, point.y) +
        " " +
        point.x +
        "," +
        point.y
      );
    })
    .join(" ");
  return { points, line };
}

/** Inside a trend drawing: the chart tooltip, hover line and dot for the interval under the pointer. */
function TrendHover({
  points,
  values,
  scope,
}: {
  points: { x: number; y: number }[];
  values: number[];
  scope: GalleryScope;
}) {
  const { times, formatTooltip } = useMemo(() => {
    const times = activityTimes(scope.range);
    return { times, formatTooltip: prepareTimeAxis(times).formatTooltip };
  }, [scope.range]);
  return (
    <ChartMarkTooltip>
      {({ activeIndex, hideTooltip, getMarkProps }) => {
        const active =
          activeIndex === undefined ? undefined : points[activeIndex];
        const track = (event: PointerEvent<SVGRectElement>) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const index = Math.min(
            points.length - 1,
            Math.max(
              0,
              Math.round(
                ((event.clientX - bounds.left) / bounds.width) *
                  (points.length - 1),
              ),
            ),
          );
          const point = points[index];
          const time = times[index];
          if (!point) return;
          getMarkProps({
            index,
            heading: time !== undefined ? formatTooltip(time) : undefined,
            point,
            label: scope.measure === "runs" ? "Runs" : "Traces",
            value: (values[index] ?? 0).toLocaleString(),
          }).onPointerMove(event);
        };
        return (
          <>
            {active && (
              <g className="text-foreground" pointerEvents="none">
                <line
                  x1={active.x}
                  x2={active.x}
                  y1={0}
                  y2={32}
                  stroke="currentColor"
                  strokeOpacity={0.35}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={"M" + active.x + "," + active.y + " h0.01"}
                  stroke="currentColor"
                  strokeWidth={6}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            )}
            <rect
              width={100}
              height={32}
              fill="transparent"
              onPointerEnter={track}
              onPointerMove={track}
              onPointerLeave={hideTooltip}
            />
          </>
        );
      }}
    </ChartMarkTooltip>
  );
}

/** A smoothed grey line over an area that fades out below it. */
function LineTrend({ values, scope }: TrendValues & { scope: GalleryScope }) {
  const id = "agent-trend-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { points, line } = smoothed(values);
  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden
      className="text-muted-foreground/40 block h-8 w-full"
    >
      <defs>
        <linearGradient id={id + "-fill"} x1={0} y1={0} x2={0} y2={1}>
          <stop offset={0} stopColor="currentColor" stopOpacity={0.14} />
          <stop offset={1} stopColor="currentColor" stopOpacity={0} />
        </linearGradient>
        <linearGradient id={id + "-fade"} x1={0} y1={0} x2={1} y2={0}>
          <stop offset={0} stopColor="white" stopOpacity={0} />
          <stop offset={0.12} stopColor="white" stopOpacity={1} />
        </linearGradient>
        <mask
          id={id + "-mask"}
          maskUnits="userSpaceOnUse"
          x={0}
          y={0}
          width={100}
          height={32}
        >
          <rect width={100} height={32} fill={"url(#" + id + "-fade)"} />
        </mask>
      </defs>
      {points.length > 1 && (
        <g mask={"url(#" + id + "-mask)"}>
          <path d={line + " L100,32 L0,32 Z"} fill={"url(#" + id + "-fill)"} />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}
      {values && points.length > 1 && (
        <TrendHover points={points} values={values} scope={scope} />
      )}
    </svg>
  );
}
function Metrics({ item, scope, cost }: ItemProps & { cost: string | null }) {
  return (
    <span className="text-muted-foreground flex gap-4 overflow-hidden text-xs whitespace-nowrap">
      {item.count && (
        <span>
          {item.count} {scope.measure}
        </span>
      )}
      {cost && <span>{cost}</span>}
    </span>
  );
}

function SoftItem({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  const cost = useAgentCost(scope, item.name, trend.visible);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        className={LINK + "bg-background flex flex-col gap-4 border px-4 py-5"}
      >
        <span className="flex min-w-0 items-center gap-3">
          <AgentAvatar name={item.name} size={36} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-bold" title={item.name}>
              {item.name}
            </span>
            <Metrics item={item} scope={scope} cost={cost} />
          </span>
        </span>
        <LineTrend values={trend.values} scope={scope} />
      </Link>
    </div>
  );
}

/** One card per agent: avatar, name, count, cost and trend. A card opens the agent. */
export function AgentGalleryPreview({
  items,
  scope,
}: {
  items: GalleryItem[];
  scope: GalleryScope;
}) {
  return (
    <div className="@container">
      <div
        role="list"
        className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4"
      >
        {items.map((item) => (
          <SoftItem key={item.name} item={item} scope={scope} />
        ))}
      </div>
    </div>
  );
}
