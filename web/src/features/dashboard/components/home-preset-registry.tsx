import { type ReactNode, type Ref } from "react";
import type { HomeWidgetRecipeContext } from "@/src/features/dashboard-blocks/homeWidgetRecipes";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type FilterState, type HomeDashboardPresetId } from "@langfuse/shared";
import { type ViewVersion } from "@langfuse/shared/query";
import { type DashboardDateRangeAggregationOption } from "@/src/utils/date-range-utils";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";
import { TracesBarListCard } from "@/src/features/dashboard/components/TracesBarListCard";
import { ModelCostTableCard } from "@/src/features/dashboard/components/ModelCostTableCard";
import { ScoresTableCard } from "@/src/features/dashboard/components/ScoresTableCard";
import { TracesAndObservationsTimeSeriesCard } from "@/src/features/dashboard/components/TracesAndObservationsTimeSeriesCard";
import { ModelUsageCard } from "@/src/features/dashboard/components/ModelUsageCard";
import { UserConsumptionCard } from "@/src/features/dashboard/components/UserConsumptionCard";
import { ScoresCard } from "@/src/features/dashboard/components/ScoresCard";
import { LatencyTableCard } from "@/src/features/dashboard/components/LatencyTableCard";
import { GenerationLatencyCard } from "@/src/features/dashboard/components/GenerationLatencyCard";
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
  sync: NonNullable<ChartProps["sync"]>;
  className: string;
  /** Intrinsic content wrapper measured in content-sized grid mode so the outer card can still fill its cell. */
  contentRef?: Ref<HTMLDivElement>;
}

/**
 * presetId → existing Home card component, rendered verbatim with its
 * existing data fetches (LFE-10693 phase 1: presets reuse today's queries
 * untouched). Keyed by the shared HomeDashboardPresetId union so this registry
 * and the curated Home dashboard definition cannot drift apart silently.
 */
const HOME_PRESETS: Record<
  HomeDashboardPresetId,
  (ctx: PresetWidgetContext) => ReactNode
> = {
  "home-traces": (ctx) => (
    <TracesBarListCard
      actions={ctx.actions}
      fillHeight={ctx.className === "h-full"}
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
      fillHeight={ctx.className === "h-full"}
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
      fillHeight={ctx.className === "h-full"}
      projectId={ctx.projectId}
      globalFilterState={ctx.mergedFilterState}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
    />
  ),
  "home-traces-obs-time-series": (ctx) => (
    <TracesAndObservationsTimeSeriesCard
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
  ),
  "home-model-usage": (ctx) => (
    <ModelUsageCard
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      fillHeight={ctx.className === "h-full"}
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
  ),
  "home-users": (ctx) => (
    <UserConsumptionCard
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      fillHeight={ctx.className === "h-full"}
      projectId={ctx.projectId}
      globalFilterState={ctx.globalFilterState}
      fromTimestamp={ctx.fromTimestamp}
      toTimestamp={ctx.toTimestamp}
      isLoading={ctx.isLoading}
      metricsVersion={ctx.metricsVersion}
      schedulerId={ctx.schedulerId}
    />
  ),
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
  "home-generation-latency": (ctx) => (
    <GenerationLatencyCard
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      fillHeight={ctx.className === "h-full"}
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
  ),
  "home-score-analytics": (ctx) => (
    <ScoreAnalytics
      actions={ctx.actions}
      actionsForSelection={ctx.actionsForSelection}
      className={ctx.className}
      contentRef={ctx.contentRef}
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

/**
 * Display metadata for the preset picker (Add Widget dialog). `illustration`
 * chart-type illustration keys. `v2` overrides the label for a card that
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
    name: "Model costs",
    description: "Cost and token usage per model",
    illustration: "PIVOT_TABLE",
  },
  "home-scores-table": {
    name: "Scores",
    description: "Score counts and averages by name",
    illustration: "PIVOT_TABLE",
  },
  "home-traces-obs-time-series": {
    name: "Traces and observations over time",
    description: "Traffic volume by day",
    illustration: "BAR_TIME_SERIES",
  },
  "home-model-usage": {
    name: "Model usage",
    description: "Cost and usage over time, by model or by type",
    illustration: "AREA_TIME_SERIES",
  },
  "home-users": {
    name: "User consumption",
    description: "Token cost and trace counts per user",
    illustration: "HORIZONTAL_BAR",
  },
  "home-chart-scores": {
    name: "Scores over time",
    description: "Moving average per score",
    illustration: "LINE_TIME_SERIES",
  },
  "home-latency-table-traces": {
    name: "Trace latency percentiles",
    description: "p50–p99 latencies per trace name",
    illustration: "PIVOT_TABLE",
    v2: {
      name: "Root observation latency percentiles",
      description: "p50–p99 root observation latencies per trace name",
    },
  },
  "home-latency-table-generations": {
    name: "Generation latency percentiles",
    description: "p50–p99 latencies per generation name",
    illustration: "PIVOT_TABLE",
  },
  "home-latency-table-observations": {
    name: "Observation latency percentiles",
    description: "p50–p99 latencies per observation type and name",
    illustration: "PIVOT_TABLE",
  },
  "home-generation-latency": {
    name: "Model latencies",
    description: "Latency percentiles per model",
    illustration: "LINE_TIME_SERIES",
  },
  "home-score-analytics": {
    name: "Score analytics",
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
