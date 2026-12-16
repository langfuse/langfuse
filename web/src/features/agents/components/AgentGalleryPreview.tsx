import { createContext, type PointerEvent, use, useId, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { ChartMarkTooltip } from "@/src/components/design-system/charts/ChartMarkTooltip/ChartMarkTooltip";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { costFormatter } from "@/src/fns/formatting/costFormatter.pure";
import { latencyFormatter } from "@/src/fns/formatting/latencyFormatter.pure";
import { formatDistanceToNow } from "date-fns";
import { Card } from "@/src/components/design-system/Card/Card";
import {
  activityTimes,
  activityValues,
  AGENT_RUN_RECIPES,
  type AgentRecipe,
  agentQuery,
} from "../lib/agentQueries";
import { useAgentLastRun } from "../hooks/useAgentLastRun";
import { useNearViewport } from "../hooks/useNearViewport";
import { type AgentListMeasure } from "../hooks/useAgentListCounts";
import { AgentAvatar } from "./AgentAvatar";
import { AgentMarkTile } from "./AgentMarkTile";

type GalleryLook = "soft-lighter" | "side" | "table" | "plus";
const LINE_HEIGHTS = {
  lg: "h-16",
  md: "h-12",
  sm: "h-10",
  xs: "h-8",
  off: "hidden",
} as const;
type LineHeight = keyof typeof LINE_HEIGHTS;
type GalleryItem = { name: string; count: string; href: string };
type GalleryScope = {
  projectId: string;
  range: AbsoluteTimeRange;
  measure: AgentListMeasure;
};
type ItemProps = { item: GalleryItem; scope: GalleryScope };

const LINK =
  "ph-no-capture focus-visible:ring-ring hover:bg-muted/50 rounded-md focus-visible:ring-2 focus-visible:outline-hidden ";
const UNIT = { traces: "Traces", runs: "Runs" } as const;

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
  return costFormatter(
    priced.reduce((total, row) => total + Number(row.sum_costByType ?? 0), 0),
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

const DAY = 86_400_000;
/** The date as the dashboard chart tooltips write it; intervals shorter than a day carry the time. */
const intervalLabel = (time: Date, withTime: boolean) =>
  time.toLocaleString(
    "en-US",
    withTime
      ? {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }
      : { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" },
  );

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
  const times = activityTimes(scope.range);
  const withTime =
    (times[1]?.getTime() ?? DAY) - (times[0]?.getTime() ?? 0) < DAY;
  return (
    <ChartMarkTooltip placementStrategy="chart-bottom">
      {({ activeIndex, hideTooltip, getReferenceProps }) => {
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
          getReferenceProps({
            type: "items",
            index,
            heading: time ? intervalLabel(time, withTime) : undefined,
            anchor: { type: "point", x: point.x, y: point.y },
            items: [
              {
                id: "value",
                label: scope.measure === "runs" ? "Runs" : "Traces",
                value: (values[index] ?? 0).toLocaleString(),
              },
            ],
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

const FAINT_SIZES = {
  wide: "h-8 w-full",
  row: "h-6 w-full",
  inline: "h-6 w-32 shrink-0",
  mini: "h-6 w-20 shrink-0",
};

/** The smoothed line alone: one pixel, at reduced strength. */
function FaintTrend({
  values,
  size,
  scope,
}: TrendValues & {
  size: keyof typeof FAINT_SIZES;
  /** Given, the trend answers the pointer with the interval under it. */
  scope?: GalleryScope;
}) {
  const { points, line } = smoothed(values);
  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden
      className={"text-muted-foreground/40 block " + FAINT_SIZES[size]}
    >
      {points.length > 1 && (
        <path
          d={line}
          fill="none"
          stroke="currentColor"
          strokeWidth={1}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {scope && values && points.length > 1 && (
        <TrendHover points={points} values={values} scope={scope} />
      )}
    </svg>
  );
}

const LINE_TONES = {
  base: "text-muted-foreground",
  light: "text-muted-foreground/60",
  lighter: "text-muted-foreground/40",
};

/** A smoothed grey line over an area that fades out below it; a lighter tone softens both. */
function LineTrend({
  values,
  tone,
  height,
  scope,
}: TrendValues & {
  tone: keyof typeof LINE_TONES;
  height: LineHeight;
  scope: GalleryScope;
}) {
  const id = "agent-trend-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { points, line } = smoothed(values);
  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden
      className={LINE_TONES[tone] + " block w-full " + LINE_HEIGHTS[height]}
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
        <LineTrend
          tone="lighter"
          values={trend.values}
          height="xs"
          scope={scope}
        />
      </Link>
    </div>
  );
}

type GalleryProps = {
  look: GalleryLook;
  items: GalleryItem[];
  scope: GalleryScope;
};
type PointAt = (name: string | null) => void;
const TableScope = createContext<GalleryScope | null>(null);
function useTableScope() {
  const scope = use(TableScope);
  if (!scope) throw new Error("The agent table cells need their scope");
  return scope;
}

function NameCell({ item }: { item: GalleryItem }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AgentMarkTile name={item.name} size="lg" kind="avatar" />
      <Link
        href={item.href}
        prefetch={false}
        className="ph-no-capture truncate font-bold hover:underline"
        title={item.name}
      >
        {item.name}
      </Link>
    </span>
  );
}

function UnitHeader() {
  return UNIT[useTableScope().measure];
}

function CostCell({ name }: { name: string }) {
  const scope = useTableScope();
  const { ref, visible } = useNearViewport();
  const cost = useAgentCost(scope, name, visible);
  return <div ref={ref}>{cost ?? <EmptyValue />}</div>;
}

function TrendCell({ name }: { name: string }) {
  const scope = useTableScope();
  const trend = useAgentTrend(scope, name);
  return (
    <div ref={trend.ref} className="w-full">
      <FaintTrend values={trend.values} size="row" scope={scope} />
    </div>
  );
}

const TABLE_COLUMNS = [
  createTableColumn<GalleryItem, string>({
    accessorKey: "name",
    header: "Agent",
    size: 220,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (_, { row }) => <NameCell item={row.original} />,
  }),
  createTableColumn<GalleryItem, string>({
    accessorKey: "count",
    header: () => <UnitHeader />,
    size: 76,
    loadingCell: <SkeletonText length={8} />,
    renderCell: (count) => (count ? <span>{count}</span> : <EmptyValue />),
  }),
  createTableColumn<GalleryItem, string>({
    accessorFn: (row) => row.name,
    id: "cost",
    header: "Cost",
    size: 96,
    loadingCell: <SkeletonText length={8} />,
    renderCell: (name) => (name ? <CostCell name={name} /> : <EmptyValue />),
  }),
  createTableColumn<GalleryItem, string>({
    accessorFn: (row) => row.name,
    id: "trend",
    header: () => <span className="sr-only">Trend</span>,
    size: 104,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (name) => (name ? <TrendCell name={name} /> : <EmptyValue />),
  }),
];

/** One row per agent in the shared table card; a row opens the agent. */
function TableLook({ items, scope }: Omit<GalleryProps, "look">) {
  const router = useRouter();
  const signature = JSON.stringify(items);
  const rows = useMemo(
    () => JSON.parse(signature) as GalleryItem[],
    [signature],
  );
  return (
    <TableScope value={scope}>
      <TableCard
        tableName="agents"
        height="fill"
        columns={TABLE_COLUMNS}
        data={{ status: "success", data: rows }}
        enableColumnResizing={false}
        onRowClick={(row) => {
          router.push(row.href);
        }}
        getRowLabel={(row) => row.name}
      />
    </TableScope>
  );
}

function CompactItem({
  item,
  scope,
  onPoint,
}: ItemProps & { onPoint?: PointAt }) {
  const trend = useAgentTrend(scope, item.name);
  const cost = useAgentCost(scope, item.name, trend.visible);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        onPointerEnter={onPoint && (() => onPoint(item.name))}
        onPointerLeave={onPoint && (() => onPoint(null))}
        onFocus={() => onPoint?.(item.name)}
        onBlur={() => onPoint?.(null)}
        className={LINK + "flex items-center gap-3 " + "-mx-2 p-2"}
      >
        <AgentAvatar name={item.name} size={36} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-bold" title={item.name}>
            {item.name}
          </span>
          <Metrics item={item} scope={scope} cost={cost} />
        </span>
        <FaintTrend values={trend.values} size="mini" scope={scope} />
      </Link>
    </div>
  );
}
/** One recipe's rows for an agent, read through the dashboard scheduler. */
function useAgentRows(scope: GalleryScope, name: string, kind: AgentRecipe) {
  const query = useScheduledDashboardExecuteQuery(
    {
      projectId: scope.projectId,
      agentScope: AGENT_RUN_RECIPES.has(kind)
        ? { name, requireRun: true }
        : { name },
      version: "v2",
      query: agentQuery(scope.range, kind),
    },
    {
      queryId: "agents:plus:" + kind + ":" + name,
      retry: 1,
      useSSE: true,
    },
  );
  return query.data;
}

/** The numbers under an agent's name in the table+ look; mounted once the row is near the viewport. */
/** Fixed cells, so each number starts at the same place in every row. */
const PLUS_CELLS = {
  count: "w-20 shrink-0",
  cost: "w-16 shrink-0",
  latency: "w-20 shrink-0",
};

function PlusNumbers({ item, scope }: ItemProps) {
  const cost = useAgentCost(scope, item.name, true);
  const latency = useAgentRows(scope, item.name, "latency");
  const lastRun = useAgentLastRun(scope.projectId, item.name, scope.range);
  const p95 = latency?.[0]?.p95_latency;
  return (
    <>
      <span className={PLUS_CELLS.cost}>{cost}</span>
      <span className={PLUS_CELLS.latency}>
        {p95 !== null && p95 !== undefined
          ? "p95 " + latencyFormatter(Number(p95))
          : null}
      </span>
      {lastRun && (
        <span>
          Last run {formatDistanceToNow(new Date(lastRun), { addSuffix: true })}
        </span>
      )}
    </>
  );
}

/** One agent as a row that opens it: name, numbers, trend. */
function PlusRow({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  return (
    <li>
      <Link
        href={item.href}
        prefetch={false}
        className="ph-no-capture group/row hover:bg-muted/50 focus-visible:inset-ring-foreground/40 flex items-center gap-6 px-4 py-4 focus-visible:inset-ring focus-visible:outline-hidden"
      >
        <div ref={trend.ref} className="flex min-w-0 flex-1 items-center gap-3">
          <AgentMarkTile name={item.name} size="xl" kind="avatar" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className="truncate text-base font-bold underline-offset-2 group-hover/row:underline"
              title={item.name}
            >
              {item.name}
            </span>
            <p className="text-muted-foreground flex flex-wrap gap-x-2 gap-y-1 text-xs tabular-nums">
              <span className={PLUS_CELLS.count}>
                {item.count} {scope.measure}
              </span>
              {trend.visible && <PlusNumbers item={item} scope={scope} />}
            </p>
          </div>
        </div>
        <div className="w-48 shrink-0">
          <LineTrend
            values={trend.values}
            tone="light"
            height="sm"
            scope={scope}
          />
        </div>
      </Link>
    </li>
  );
}

export function AgentGalleryPreview({
  look,
  items,
  scope,
  onPoint,
}: GalleryProps & { onPoint?: PointAt }) {
  if (look === "table") return <TableLook items={items} scope={scope} />;
  if (look === "plus")
    return (
      <Card>
        <ul className="flex flex-col divide-y">
          {items.map((item) => (
            <PlusRow key={item.name} item={item} scope={scope} />
          ))}
        </ul>
      </Card>
    );
  if (look === "side")
    return (
      <div role="list" className="flex flex-col gap-2">
        {items.map((item) => (
          <CompactItem
            key={item.name}
            item={item}
            scope={scope}
            onPoint={onPoint}
          />
        ))}
      </div>
    );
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
