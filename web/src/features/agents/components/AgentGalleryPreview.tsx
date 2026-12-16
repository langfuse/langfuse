import {
  createContext,
  type PointerEvent,
  use,
  useId,
  useMemo,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { ArrowUpRight } from "@langfuse/icons";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { ChartMarkTooltip } from "@/src/components/design-system/charts/ChartMarkTooltip/ChartMarkTooltip";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { api } from "@/src/utils/api";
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
import { AgentMark } from "../marks/AgentMark";
import { AGENT_COLORS, identityOfAgent } from "../marks/agentMarks";
import evaluatorCard from "@/src/features/evals/v2/components/EvaluatorRecommendedCard/EvaluatorRecommendedCard.module.css";
import { AgentAvatar } from "./AgentAvatar";
import { AgentMarkTile } from "./AgentMarkTile";

// Review scaffold: looks for the agent gallery on All agents, picked with `gallery=` in the address.
const GALLERY_LOOKS = [
  "cards",
  "strip",
  "rows",
  "tiles",
  "mini",
  "soft",
  "soft-light",
  "soft-lighter",
  "soft-faint",
  "soft-wash",
  "soft-bars",
  "soft-heat",
  "soft-inline",
  "table",
  "plus",
  "stack",
  "board",
  "side",
] as const;
type GalleryLook = (typeof GALLERY_LOOKS)[number];

export const galleryLookOf = (value: unknown): GalleryLook | null =>
  GALLERY_LOOKS.find((look) => look === value) ?? null;

// Heights under review for the trend on the soft cards, picked with `trend=` in the address.
const LINE_HEIGHTS = {
  lg: "h-16",
  md: "h-12",
  sm: "h-10",
  xs: "h-8",
  off: "hidden",
} as const;
type LineHeight = keyof typeof LINE_HEIGHTS;

export const trendHeightOf = (value: unknown): LineHeight =>
  value === "lg" || value === "md" || value === "sm" || value === "off"
    ? value
    : "xs";

type GalleryItem = { name: string; count: string; href: string };
type GalleryScope = {
  projectId: string;
  range: AbsoluteTimeRange;
  measure: AgentListMeasure;
  /** `wrapped` draws the gradient circles under review instead of the marks. */
  avatar: "marks" | "wrapped";
  /** How tall the trend on a soft card is. */
  trend: LineHeight;
  /** `eval` styles a soft card like an evaluator gallery card. */
  card: "soft" | "eval";
};
type ItemProps = { item: GalleryItem; scope: GalleryScope };

const LINK =
  "ph-no-capture focus-visible:ring-ring hover:bg-muted/50 rounded-md focus-visible:ring-2 focus-visible:outline-hidden ";
// The evaluator gallery card: popover fill, larger radius, a shadow on hover in place of a fill.
const EVAL_LINK =
  "ph-no-capture focus-visible:ring-ring bg-popover rounded-lg focus-visible:ring-2 focus-visible:outline-hidden " +
  evaluatorCard.card +
  " ";
const UNIT = { traces: "Traces", runs: "Runs" } as const;

/** The agent's traces or runs per interval, read once the item nears the viewport. */
function useAgentTrend(scope: GalleryScope, name: string) {
  const { ref, visible } = useNearViewport();
  const [attempt, setAttempt] = useState(0);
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
      refreshKey: attempt,
      retry: 1,
      trpc: { context: { skipBatch: true } },
    },
  );
  const rows = (query.data ?? []).map((row) => ({
    time_dimension: String(row.time_dimension),
    count_count: Number(row[runs ? "count_count" : "uniq_traceId"] ?? 0),
  }));
  return {
    ref,
    visible,
    rows,
    // The interval the period ends in is still filling, so it is left off the trend.
    values: query.data ? activityValues(rows, scope.range).slice(0, -1) : null,
    isPending: query.isPending,
    isError: query.isError,
    retry: () => setAttempt(attempt + 1),
  };
}

/** The agent's avatar: its mark, on its tinted square unless `bare`, or a gradient circle. */
function Avatar({
  name,
  scope,
  bare = false,
  large = false,
}: {
  name: string;
  scope: GalleryScope;
  bare?: boolean;
  /** Two text lines tall, for an item that leads with the avatar. */
  large?: boolean;
}) {
  const identity = identityOfAgent(name);
  if (scope.avatar === "wrapped")
    return <AgentAvatar name={name} size={large ? 36 : 28} />;
  if (bare) return <AgentMark identity={identity} />;
  return <AgentMarkTile name={name} size={large ? "lg" : "sm"} kind="mark" />;
}

/** Recorded generation cost of one agent over the period; null while unknown or unpriced. */
function useAgentCost(scope: GalleryScope, name: string, enabled: boolean) {
  const cost = api.dashboard.executeQuery.useQuery(
    {
      projectId: scope.projectId,
      agentScope: { name },
      version: "v2",
      query: agentQuery(scope.range, "cost"),
    },
    {
      enabled,
      staleTime: 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
      trpc: { context: { skipBatch: true } },
    },
  );
  const priced = (cost.data ?? []).filter((row) => row.costType === "total");
  if (priced.length === 0) return null;
  return costFormatter(
    priced.reduce((total, row) => total + Number(row.sum_costByType ?? 0), 0),
  );
}

const TREND_HEIGHTS = { sm: "h-8", md: "h-10" } as const;

/** A line over a soft area; in the agent's colour when a name is given. */
function Trend({
  values,
  name,
  size = "sm",
}: {
  values: number[] | null;
  name?: string;
  size?: keyof typeof TREND_HEIGHTS;
}) {
  const identity = name === undefined ? undefined : identityOfAgent(name);
  const series = values ?? [];
  const maximum = Math.max(1, ...series);
  // A series that never moves sits mid-height, so it reads as a line and not a filled block.
  const level = series.every((value) => value === series[0]);
  const points = series.map((value, index, all) => ({
    x: all.length === 1 ? 50 : (index / (all.length - 1)) * 100,
    y: level && value > 0 ? 16 : 30 - (value / maximum) * 28,
  }));
  const path = points
    .map((point, index) => (index === 0 ? "M" : "L") + point.x + "," + point.y)
    .join(" ");
  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden
      className={
        "block w-full " +
        TREND_HEIGHTS[size] +
        (identity ? "" : " text-muted-foreground")
      }
      style={
        identity
          ? { color: AGENT_COLORS[identity.color % AGENT_COLORS.length] }
          : undefined
      }
    >
      {points.length > 1 && (
        <>
          <path
            d={path + " L100,32 L0,32 Z"}
            fill="currentColor"
            opacity={0.1}
          />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
    </svg>
  );
}

const within = (value: number, a: number, b: number) =>
  Math.min(Math.max(value, Math.min(a, b)), Math.max(a, b));

type SoftTrendLook =
  | "line"
  | "light"
  | "lighter"
  | "faint"
  | "wash"
  | "bars"
  | "heat"
  | "inline";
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

/** The area alone, in the muted surface colour, bleeding to the card's lower edges. */
function WashTrend({ values }: TrendValues) {
  const { points, line } = smoothed(values);
  return (
    <span className="-mx-4 -mb-5 block h-12">
      <svg
        viewBox="0 0 100 32"
        preserveAspectRatio="none"
        aria-hidden
        className="text-muted block size-full"
      >
        {points.length > 1 && (
          <path d={line + " L100,32 L0,32 Z"} fill="currentColor" />
        )}
      </svg>
    </span>
  );
}

function barHeight(value: number, maximum: number, level: boolean) {
  if (value === 0) return 0;
  if (level) return 16;
  return Math.max(1, (value / maximum) * 32);
}

/** One bar per interval in the border colour. */
function BarsTrend({ values }: TrendValues) {
  const series = values ?? [];
  const maximum = Math.max(1, ...series);
  const level = series.every((value) => value === series[0]);
  return (
    <svg
      viewBox={"0 0 " + Math.max(1, series.length) + " 32"}
      preserveAspectRatio="none"
      aria-hidden
      className="text-border block h-8 w-full"
    >
      {series.map((value, index) => {
        const height = barHeight(value, maximum, level);
        return (
          <rect
            key={index}
            x={index + 0.15}
            y={32 - height}
            width={0.7}
            height={height}
            fill="currentColor"
          />
        );
      })}
    </svg>
  );
}

const HEAT_STEPS = [
  "bg-muted",
  "bg-muted-foreground/15",
  "bg-muted-foreground/25",
  "bg-muted-foreground/35",
  "bg-muted-foreground/50",
];

function heatStep(value: number, maximum: number, level: boolean) {
  if (value === 0) return 0;
  if (level) return 2;
  return Math.min(4, 1 + Math.floor((value / maximum) * 4));
}

/** One cell per interval; a busier interval is a darker grey. */
function HeatTrend({ values }: TrendValues) {
  const series = values ?? [];
  const maximum = Math.max(1, ...series);
  const level = series.every((value) => value === series[0]);
  return (
    <span aria-hidden className="flex h-2 gap-0.5">
      {series.map((value, index) => (
        <span
          key={index}
          className={
            "flex-1 rounded-sm " + HEAT_STEPS[heatStep(value, maximum, level)]
          }
        />
      ))}
    </span>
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

function SoftTrend({
  look,
  values,
  height,
  scope,
}: TrendValues & {
  look: SoftTrendLook;
  height: LineHeight;
  scope: GalleryScope;
}) {
  if (look === "faint") return <FaintTrend values={values} size="wide" />;
  if (look === "inline") return <FaintTrend values={values} size="inline" />;
  if (look === "wash") return <WashTrend values={values} />;
  if (look === "bars") return <BarsTrend values={values} />;
  if (look === "heat") return <HeatTrend values={values} />;
  if (look === "light")
    return (
      <LineTrend values={values} tone="light" height={height} scope={scope} />
    );
  if (look === "lighter")
    return (
      <LineTrend values={values} tone="lighter" height={height} scope={scope} />
    );
  return (
    <LineTrend values={values} tone="base" height={height} scope={scope} />
  );
}

/** The agent's count and, when priced, its cost on one muted line. */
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

const SOFT_CARD: Record<SoftTrendLook, string> = {
  line: "flex-col gap-4",
  light: "flex-col gap-4",
  lighter: "flex-col gap-4",
  faint: "flex-col gap-4",
  wash: "flex-col gap-4 overflow-hidden",
  bars: "flex-col gap-4",
  heat: "flex-col gap-4",
  inline: "items-center gap-3",
};

function SoftItem({ item, scope, look }: ItemProps & { look: SoftTrendLook }) {
  const trend = useAgentTrend(scope, item.name);
  const cost = useAgentCost(scope, item.name, trend.visible);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        className={
          (scope.card === "eval"
            ? EVAL_LINK + "flex border p-3 "
            : LINK + "bg-background flex border px-4 py-5 ") + SOFT_CARD[look]
        }
      >
        <span
          className={
            "flex min-w-0 items-center gap-3" +
            (look === "inline" ? " flex-1" : "")
          }
        >
          <Avatar name={item.name} scope={scope} large />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-bold" title={item.name}>
              {item.name}
            </span>
            <Metrics item={item} scope={scope} cost={cost} />
          </span>
        </span>
        <SoftTrend
          look={look}
          values={trend.values}
          height={scope.trend}
          scope={scope}
        />
      </Link>
    </div>
  );
}

function CardItem({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        className={LINK + "flex flex-col gap-3 border p-3"}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Avatar name={item.name} scope={scope} />
          <span className="truncate text-sm font-bold" title={item.name}>
            {item.name}
          </span>
        </span>
        <span className="flex items-baseline gap-1">
          <span className="text-xl font-bold tabular-nums">
            {item.count || "—"}
          </span>
          <span className="text-muted-foreground text-xs">{scope.measure}</span>
        </span>
        <Trend
          values={trend.values}
          name={scope.avatar === "marks" ? item.name : undefined}
          size="md"
        />
      </Link>
    </div>
  );
}

function StripItem({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  return (
    <div ref={trend.ref} role="listitem" className="bg-background">
      <Link
        href={item.href}
        prefetch={false}
        className="ph-no-capture focus-visible:ring-ring hover:bg-muted/50 flex items-end justify-between gap-4 p-3 focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <Avatar name={item.name} scope={scope} bare />
            <span className="truncate" title={item.name}>
              {item.name}
            </span>
          </span>
          <span className="text-xl font-bold tabular-nums">
            {item.count || "—"}
          </span>
        </span>
        <span className="w-24 shrink-0">
          <Trend values={trend.values} />
        </span>
      </Link>
    </div>
  );
}

function RowItem({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  const cost = useAgentCost(scope, item.name, trend.visible);
  return (
    <div ref={trend.ref} role="row" className="border-b last:border-b-0">
      <Link
        href={item.href}
        prefetch={false}
        className="ph-no-capture focus-visible:ring-ring hover:bg-muted/50 grid grid-cols-12 items-center gap-3 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
      >
        <span
          role="cell"
          className="col-span-5 flex min-w-0 items-center gap-2"
        >
          <Avatar name={item.name} scope={scope} />
          <span className="truncate" title={item.name}>
            {item.name}
          </span>
        </span>
        <span role="cell" className="col-span-2 text-right tabular-nums">
          {item.count || "—"}
        </span>
        <span role="cell" className="col-span-2 text-right tabular-nums">
          {cost ?? "—"}
        </span>
        <span role="cell" className="col-span-3">
          <Trend values={trend.values} />
        </span>
      </Link>
    </div>
  );
}

function tileContent(trend: ReturnType<typeof useAgentTrend>) {
  if (trend.isError)
    return {
      type: "error" as const,
      message: "This widget could not load.",
      onRetry: trend.retry,
    };
  if (trend.isPending)
    return { type: "loading" as const, progress: { type: "spinner" as const } };
  return undefined;
}

function TileItem({ item, scope }: ItemProps) {
  const router = useRouter();
  const trend = useAgentTrend(scope, item.name);
  const label = UNIT[scope.measure];
  const content = tileContent(trend);
  return (
    <div ref={trend.ref} role="listitem" className="h-56">
      <WidgetChartCard
        title={item.name}
        chartType="AREA_TIME_SERIES"
        data={trend.rows.map((row) => ({
          time_dimension: row.time_dimension,
          dimension: label,
          metric: row.count_count,
        }))}
        label={label}
        missingValue="zero"
        content={content}
        actions={{
          buttons: [
            {
              id: "open",
              label: "Open agent",
              icon: ArrowUpRight,
              onClick: () => {
                router.push(item.href);
              },
            },
          ],
        }}
      />
    </div>
  );
}

function MiniItem({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        className={LINK + "flex flex-col gap-1"}
      >
        <span className="flex items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <Avatar name={item.name} scope={scope} bare />
            <span className="truncate" title={item.name}>
              {item.name}
            </span>
          </span>
          <span className="text-muted-foreground tabular-nums">
            {item.count}
          </span>
        </span>
        <Trend
          values={trend.values}
          name={scope.avatar === "marks" ? item.name : undefined}
        />
      </Link>
    </div>
  );
}

const SOFT_TREND: Record<GalleryLook, SoftTrendLook | null> = {
  cards: null,
  strip: null,
  rows: null,
  tiles: null,
  mini: null,
  soft: "line",
  "soft-light": "light",
  "soft-lighter": "lighter",
  "soft-faint": "faint",
  "soft-wash": "wash",
  "soft-bars": "bars",
  "soft-heat": "heat",
  "soft-inline": "inline",
  table: null,
  plus: null,
  stack: null,
  board: null,
  side: null,
};

type GalleryProps = {
  look: GalleryLook;
  items: GalleryItem[];
  scope: GalleryScope;
};
type Section = { title: string | null; items: GalleryItem[] };
type PointAt = (name: string | null) => void;

// Placeholder split for the look review: the sections are cut by position, not by last activity.
const DEMO_SECTIONS = [
  { title: "Last 7 days", from: 0, to: 8 },
  { title: "Last 30 days", from: 8, to: 14 },
  { title: "Inactive", from: 14, to: undefined },
];

function sectionsOf(items: GalleryItem[], sectioned: boolean): Section[] {
  if (!sectioned) return [{ title: null, items }];
  return DEMO_SECTIONS.map((section) => ({
    title: section.title,
    items: items.slice(section.from, section.to),
  })).filter((section) => section.items.length > 0);
}

/** A section heading that stays in view while its section scrolls. */
function SectionTitle({ title }: { title: string }) {
  return (
    <h3 className="bg-background text-muted-foreground sticky top-0 z-10 py-2 text-sm">
      {title}
    </h3>
  );
}

const COLUMNS = "grid grid-cols-12 items-center gap-6 px-4 ";

const TableScope = createContext<GalleryScope | null>(null);
function useTableScope() {
  const scope = use(TableScope);
  if (!scope) throw new Error("The agent table cells need their scope");
  return scope;
}

function NameCell({ item }: { item: GalleryItem }) {
  const scope = useTableScope();
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AgentMarkTile
        name={item.name}
        size="lg"
        kind={scope.avatar === "wrapped" ? "avatar" : "mark"}
      />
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
function TableLook({
  sections,
  scope,
}: {
  sections: Section[];
  scope: GalleryScope;
}) {
  const router = useRouter();
  // The rows arrive as a fresh array on every render; the table needs them stable.
  const signature = JSON.stringify(
    sections.flatMap((section) => section.items),
  );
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

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <span className="col-span-2 flex flex-col text-right">
      <span className="text-sm tabular-nums">{value}</span>
      <span className="text-muted-foreground text-xs">{label}</span>
    </span>
  );
}

function StackItem({ item, scope }: ItemProps) {
  const trend = useAgentTrend(scope, item.name);
  const cost = useAgentCost(scope, item.name, trend.visible);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        className={LINK + COLUMNS + "border py-3"}
      >
        <span className="col-span-5 flex min-w-0 items-center gap-3">
          <Avatar name={item.name} scope={scope} large />
          <span className="truncate text-sm font-bold" title={item.name}>
            {item.name}
          </span>
        </span>
        <Figure value={item.count || "—"} label={scope.measure} />
        <Figure value={cost ?? "—"} label="cost" />
        <span className="col-span-3">
          <FaintTrend values={trend.values} size="row" />
        </span>
      </Link>
    </div>
  );
}

/** Full-width cards stacked one under the other, their figures in shared columns. */
function StackLook({
  sections,
  scope,
}: {
  sections: Section[];
  scope: GalleryScope;
}) {
  return (
    <div className="flex flex-col gap-4">
      {sections.map((section) => (
        <section key={section.title ?? "all"} className="flex flex-col">
          {section.title !== null && <SectionTitle title={section.title} />}
          <div role="list" className="flex flex-col gap-2">
            {section.items.map((item) => (
              <StackItem key={item.name} item={item} scope={scope} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Avatar, name and metrics on one row with a small trend; a card when `bordered`. */
function CompactItem({
  item,
  scope,
  bordered,
  onPoint,
}: ItemProps & { bordered: boolean; onPoint?: PointAt }) {
  const trend = useAgentTrend(scope, item.name);
  const cost = useAgentCost(scope, item.name, trend.visible);
  return (
    <div ref={trend.ref} role="listitem">
      <Link
        href={item.href}
        prefetch={false}
        onPointerEnter={onPoint && (() => onPoint(item.name))}
        onPointerLeave={onPoint && (() => onPoint(null))}
        className={
          LINK +
          "flex items-center gap-3 " +
          (bordered ? "border p-3" : "-mx-2 p-2")
        }
      >
        <Avatar name={item.name} scope={scope} large />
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

/** Compact items in one borderless column, or as cards in a column per section when `board`. */
function CompactLook({
  sections,
  scope,
  board,
  onPoint,
}: {
  sections: Section[];
  scope: GalleryScope;
  board: boolean;
  onPoint?: PointAt;
}) {
  return (
    <div className="@container">
      <div
        className={
          board
            ? "grid grid-cols-1 items-start gap-4 @3xl:grid-cols-3"
            : "flex flex-col gap-4"
        }
      >
        {sections.map((section) => (
          <section key={section.title ?? "all"} className="flex flex-col">
            {section.title !== null && <SectionTitle title={section.title} />}
            <div role="list" className="flex flex-col gap-2">
              {section.items.map((item) => (
                <CompactItem
                  key={item.name}
                  item={item}
                  scope={scope}
                  bordered={board}
                  onPoint={onPoint}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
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
      trpc: { context: { skipBatch: true } },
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
          <AgentMarkTile
            name={item.name}
            size="xl"
            kind={scope.avatar === "wrapped" ? "avatar" : "mark"}
          />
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

/** Review scaffold: agents as a repository-style list: name, numbers, trend. */
function PlusLook({
  sections,
  scope,
}: {
  sections: Section[];
  scope: GalleryScope;
}) {
  return (
    <Card>
      <ul className="flex flex-col divide-y">
        {sections
          .flatMap((section) => section.items)
          .map((item) => (
            <PlusRow key={item.name} item={item} scope={scope} />
          ))}
      </ul>
    </Card>
  );
}

/** Every agent as one item with its number and trend, in the look under review. */
export function AgentGalleryPreview({
  sectioned = false,
  onPoint,
  ...gallery
}: GalleryProps & {
  /** Splits the items under section headings; the board look is always split. */
  sectioned?: boolean;
  /** Told which agent the pointer is on, for the side look next to the call flow. */
  onPoint?: PointAt;
}) {
  const { look, scope } = gallery;
  const sections = sectionsOf(gallery.items, sectioned || look === "board");
  if (look === "table") return <TableLook sections={sections} scope={scope} />;
  if (look === "plus") return <PlusLook sections={sections} scope={scope} />;
  if (look === "stack") return <StackLook sections={sections} scope={scope} />;
  if (look === "board" || look === "side")
    return (
      <CompactLook
        sections={sections}
        scope={scope}
        board={look === "board"}
        onPoint={onPoint}
      />
    );
  return (
    <div className="flex flex-col gap-4">
      {sections.map((section) => (
        <section key={section.title ?? "all"} className="flex flex-col">
          {section.title !== null && <SectionTitle title={section.title} />}
          <Gallery {...gallery} items={section.items} />
        </section>
      ))}
    </div>
  );
}

function Gallery({ look, items, scope }: GalleryProps) {
  if (look === "rows")
    return (
      <div role="table" className="shrink-0 overflow-hidden rounded-md border">
        <div
          role="row"
          className="text-muted-foreground grid grid-cols-12 items-center gap-3 border-b px-3 py-2 text-xs"
        >
          <span role="columnheader" className="col-span-5">
            Agent
          </span>
          <span role="columnheader" className="col-span-2 text-right">
            {UNIT[scope.measure]}
          </span>
          <span role="columnheader" className="col-span-2 text-right">
            Cost
          </span>
          <span role="columnheader" className="col-span-3">
            <span className="sr-only">Trend</span>
          </span>
        </div>
        {items.map((item) => (
          <RowItem key={item.name} item={item} scope={scope} />
        ))}
      </div>
    );
  if (look === "strip") {
    // Blank cells close the last row, so the divider colour never shows through.
    const blanks = (4 - (items.length % 4)) % 4;
    return (
      <div className="@container">
        <div
          role="list"
          className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-md border @2xl:grid-cols-4"
        >
          {items.map((item) => (
            <StripItem key={item.name} item={item} scope={scope} />
          ))}
          {Array.from({ length: blanks }, (_, index) => (
            <div
              key={index}
              aria-hidden
              className={
                "bg-background" +
                (index < items.length % 2 ? "" : " hidden @2xl:block")
              }
            />
          ))}
        </div>
      </div>
    );
  }
  if (look === "mini")
    return (
      <div className="@container">
        <div
          role="list"
          className="grid grid-cols-2 gap-x-6 gap-y-4 @2xl:grid-cols-4 @6xl:grid-cols-5"
        >
          {items.map((item) => (
            <MiniItem key={item.name} item={item} scope={scope} />
          ))}
        </div>
      </div>
    );
  const soft = SOFT_TREND[look];
  const Item = look === "tiles" ? TileItem : CardItem;
  return (
    <div className="@container">
      <div
        role="list"
        className={
          "grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3" +
          // The trend sits beside the name there, so a card needs the width of three across.
          (soft === "inline" ? "" : " @6xl:grid-cols-4")
        }
      >
        {items.map((item) =>
          soft ? (
            <SoftItem key={item.name} item={item} scope={scope} look={soft} />
          ) : (
            <Item key={item.name} item={item} scope={scope} />
          ),
        )}
      </div>
    </div>
  );
}
