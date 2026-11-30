import { type ReactNode } from "react";
import type { HomeWidgetRecipeContext } from "@/src/features/dashboard-blocks/homeWidgetRecipes";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type FilterState, type HomeDashboardPresetId } from "@langfuse/shared";
import { type ViewVersion } from "@langfuse/shared/query";
import { type DashboardDateRangeAggregationOption } from "@/src/utils/date-range-utils";
import { TracesBarListCard } from "@/src/features/dashboard/components/TracesBarListCard";
import { ModelCostTableCard } from "@/src/features/dashboard/components/ModelCostTableCard";
import { ScoresTableCard } from "@/src/features/dashboard/components/ScoresTableCard";
import { TracesAndObservationsTimeSeriesCard } from "@/src/features/dashboard/components/TracesAndObservationsTimeSeriesCard";
import {
  ModelUsageCard,
  type ModelUsageChart,
} from "@/src/features/dashboard/components/ModelUsageCard";
import { UserConsumptionCard } from "@/src/features/dashboard/components/UserConsumptionCard";
import { ScoresCard } from "@/src/features/dashboard/components/ScoresCard";
import { LatencyTableCard } from "@/src/features/dashboard/components/LatencyTableCard";
import {
  GenerationLatencyCard,
  type LatencyPercentile,
} from "@/src/features/dashboard/components/GenerationLatencyCard";
import { ScoreAnalytics } from "@/src/features/dashboard/components/score-analytics/ScoreAnalytics";

export type PresetSelection = Omit<HomeWidgetRecipeContext, "version">;
export type PresetSelectionActions = (
  selection: PresetSelection,
) => DataCardActions;

/**
 * Props bag a "preset" dashboard placement is rendered with. Derived by
 * PresetDashboardWidget from the surrounding dashboard's state (time range,
 * filters, scheduler) so the registered Home cards receive the same props the
 * bespoke Home page used to pass them.
 */
export interface PresetWidgetContext {
  actions?: DataCardActions;
  actionsForSelection?: PresetSelectionActions;
  projectId: string;
  /** Page-level filters WITHOUT the time window (time arrives as timestamps). */
  globalFilterState: FilterState;
  /** globalFilterState plus the time window as datetime filters — for legacy cards that expect it inline. */
  mergedFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
  agg: DashboardDateRangeAggregationOption;
  isLoading: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
  /** Recharts sync group for legacy preset charts. */
  syncId: string;
  sync: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
  className: string;
}

type PresetRenderer = (ctx: PresetWidgetContext) => ReactNode;

function tracesAndObservations(
  ctx: PresetWidgetContext,
  chart?: "traces" | "observations",
) {
  return (
    <TracesAndObservationsTimeSeriesCard
      chart={chart}
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      agg={ctx.agg}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
      syncId={ctx.syncId}
      sync={ctx.sync}
    />
  );
}

function modelUsage(ctx: PresetWidgetContext, chart?: ModelUsageChart) {
  return (
    <ModelUsageCard
      chart={chart}
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.mergedFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      userAndEnvFilterState={ctx.globalFilterState}
      agg={ctx.agg}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
      syncId={ctx.syncId}
      sync={ctx.sync}
    />
  );
}

function userConsumption(ctx: PresetWidgetContext, chart?: "cost" | "traces") {
  return (
    <UserConsumptionCard
      chart={chart}
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  );
}

function modelLatency(
  ctx: PresetWidgetContext,
  percentile?: LatencyPercentile,
) {
  return (
    <GenerationLatencyCard
      percentile={percentile}
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      className={ctx.className}
      projectId={ctx.projectId}
      agg={ctx.agg}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
      syncId={ctx.syncId}
      sync={ctx.sync}
    />
  );
}

/**
 * presetId → existing Home card component, rendered verbatim with its
 * existing data fetches (LFE-10693 phase 1: presets reuse today's queries
 * untouched). Keyed by the shared HomeDashboardPresetId union so this registry
 * and the curated Home dashboard definition cannot drift apart silently.
 */
const HOME_PRESETS: Record<HomeDashboardPresetId, PresetRenderer> = {
  "home-traces": (ctx) => (
    <TracesBarListCard
      actions={ctx.actions}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  ),
  "home-model-costs": (ctx) => (
    <ModelCostTableCard
      actions={ctx.actions}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  ),
  "home-scores-table": (ctx) => (
    <ScoresTableCard
      actions={ctx.actions}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.mergedFilterState}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
    />
  ),
  "home-traces-by-time": (ctx) => tracesAndObservations(ctx, "traces"),
  "home-observations-by-level": (ctx) =>
    tracesAndObservations(ctx, "observations"),
  "home-cost-by-model": (ctx) => modelUsage(ctx, "costByModel"),
  "home-cost-by-type": (ctx) => modelUsage(ctx, "costByType"),
  "home-usage-by-model": (ctx) => modelUsage(ctx, "usageByModel"),
  "home-usage-by-type": (ctx) => modelUsage(ctx, "usageByType"),
  "home-user-cost": (ctx) => userConsumption(ctx, "cost"),
  "home-user-trace-count": (ctx) => userConsumption(ctx, "traces"),
  "home-model-latency-p50": (ctx) => modelLatency(ctx, "p50"),
  "home-model-latency-p75": (ctx) => modelLatency(ctx, "p75"),
  "home-model-latency-p90": (ctx) => modelLatency(ctx, "p90"),
  "home-model-latency-p95": (ctx) => modelLatency(ctx, "p95"),
  "home-model-latency-p99": (ctx) => modelLatency(ctx, "p99"),
  // Legacy tabbed cards: render their first former tab.
  "home-traces-obs-time-series": (ctx) => tracesAndObservations(ctx),
  "home-model-usage": (ctx) => modelUsage(ctx),
  "home-users": (ctx) => userConsumption(ctx),
  "home-generation-latency": (ctx) => modelLatency(ctx),
  "home-chart-scores": (ctx) => (
    <ScoresCard
      actions={ctx.actions}
      fillHeight={ctx.className === "h-full"}
      agg={ctx.agg}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
      syncId={ctx.syncId}
      sync={ctx.sync}
    />
  ),
  "home-latency-table-traces": (ctx) => (
    <LatencyTableCard
      kind="traces"
      actions={ctx.actions}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  ),
  "home-latency-table-generations": (ctx) => (
    <LatencyTableCard
      kind="generations"
      actions={ctx.actions}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  ),
  "home-latency-table-observations": (ctx) => (
    <LatencyTableCard
      kind="observations"
      actions={ctx.actions}
      className={ctx.className}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  ),
  "home-score-analytics": (ctx) => (
    <ScoreAnalytics
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      className={ctx.className}
      agg={ctx.agg}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
      syncId={ctx.syncId}
      sync={ctx.sync}
    />
  ),
};

type HomePresetMetadata = {
  name: string;
  description: string;
  illustration: string;
};

const modelLatencyMetadata = (
  percentile: LatencyPercentile,
): HomePresetMetadata => ({
  name: `Model latency ${percentile}`,
  description: `${percentile} latency over time per model`,
  illustration: "LINE_TIME_SERIES",
});

/**
 * Display metadata for the preset picker (Add Widget dialog). `illustration`
 * keys into ChartTypeIllustration. `v2` overrides the label for a card that
 * measures something else on the v2 read path.
 */
const HOME_PRESET_METADATA: Record<
  HomeDashboardPresetId,
  HomePresetMetadata & {
    v2?: Pick<HomePresetMetadata, "name" | "description">;
  }
> = {
  "home-traces": {
    name: "Traces",
    description: "Total traces with the top trace names",
    illustration: "HORIZONTAL_BAR",
  },
  "home-model-costs": {
    name: "Model Costs",
    description: "Cost and token usage per model",
    illustration: "PIVOT_TABLE",
  },
  "home-scores-table": {
    name: "Scores",
    description: "Score counts and averages by name",
    illustration: "PIVOT_TABLE",
  },
  "home-traces-by-time": {
    name: "Traces by time",
    description: "Trace count per time bucket",
    illustration: "LINE_TIME_SERIES",
  },
  "home-observations-by-level": {
    name: "Observations by level",
    description: "Observation count per time bucket, by level",
    illustration: "LINE_TIME_SERIES",
  },
  "home-cost-by-model": {
    name: "Cost by model",
    description: "Cost over time per model",
    illustration: "LINE_TIME_SERIES",
  },
  "home-cost-by-type": {
    name: "Cost by type",
    description: "Cost over time per usage type",
    illustration: "LINE_TIME_SERIES",
  },
  "home-usage-by-model": {
    name: "Usage by model",
    description: "Token usage over time per model",
    illustration: "LINE_TIME_SERIES",
  },
  "home-usage-by-type": {
    name: "Usage by type",
    description: "Token usage over time per usage type",
    illustration: "LINE_TIME_SERIES",
  },
  "home-user-cost": {
    name: "User cost",
    description: "Token cost per user",
    illustration: "HORIZONTAL_BAR",
  },
  "home-user-trace-count": {
    name: "User trace count",
    description: "Trace count per user",
    illustration: "HORIZONTAL_BAR",
  },
  "home-model-latency-p50": modelLatencyMetadata("p50"),
  "home-model-latency-p75": modelLatencyMetadata("p75"),
  "home-model-latency-p90": modelLatencyMetadata("p90"),
  "home-model-latency-p95": modelLatencyMetadata("p95"),
  "home-model-latency-p99": modelLatencyMetadata("p99"),
  "home-traces-obs-time-series": {
    name: "Traces by time",
    description: "Trace count per time bucket",
    illustration: "LINE_TIME_SERIES",
    v2: {
      name: "Observations by level",
      description: "Observation count per time bucket, by level",
    },
  },
  "home-model-usage": {
    name: "Cost by model",
    description: "Cost over time per model",
    illustration: "LINE_TIME_SERIES",
  },
  "home-users": {
    name: "User cost",
    description: "Token cost per user",
    illustration: "HORIZONTAL_BAR",
  },
  "home-generation-latency": modelLatencyMetadata("p50"),
  "home-chart-scores": {
    name: "Scores over time",
    description: "Moving average per score",
    illustration: "LINE_TIME_SERIES",
  },
  "home-latency-table-traces": {
    name: "Trace Latency Percentiles",
    description: "p50–p99 latencies per trace name",
    illustration: "PIVOT_TABLE",
    v2: {
      name: "Root Observation Latency Percentiles",
      description: "p50–p99 root observation latencies per trace name",
    },
  },
  "home-latency-table-generations": {
    name: "Generation Latency Percentiles",
    description: "p50–p99 latencies per generation name",
    illustration: "PIVOT_TABLE",
  },
  "home-latency-table-observations": {
    name: "Observation Latency Percentiles",
    description: "p50–p99 latencies per observation type and name",
    illustration: "PIVOT_TABLE",
  },
  "home-score-analytics": {
    name: "Score Analytics",
    description: "Per-score charts and distributions for selected scores",
    illustration: "HISTOGRAM",
  },
};

export function getHomePresetMetadata(
  presetId: HomeDashboardPresetId,
  version: ViewVersion,
): HomePresetMetadata {
  const { v2, ...metadata } = HOME_PRESET_METADATA[presetId];
  return version === "v2" && v2 ? { ...metadata, ...v2 } : metadata;
}

export function getHomePreset(
  presetId: string,
): ((ctx: PresetWidgetContext) => ReactNode) | undefined {
  return (
    HOME_PRESETS as Record<
      string,
      ((ctx: PresetWidgetContext) => ReactNode) | undefined
    >
  )[presetId];
}
