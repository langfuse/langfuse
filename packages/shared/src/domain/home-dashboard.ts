import type { DashboardDefinition } from "../server/services/DashboardService/types";

/**
 * The Langfuse-curated Home dashboard (projectId = null).
 *
 * The worker upserts it into Postgres at startup (see
 * worker/src/scripts/upsertLangfuseDashboards.ts) so it behaves like any other
 * Langfuse-maintained dashboard (listed, read-only, cloneable). The web Home
 * page fetches it by this well-known id and falls back to this constant when
 * the row does not exist yet (e.g. the worker has not run).
 *
 * All placements are "preset" placements: they render the existing Home card
 * components (registered by presetId in the web preset registry) with their
 * existing data fetches — no DashboardWidget rows, no query configuration.
 *
 * When changing the definition, bump `updatedAt` so the worker upsert
 * overwrites the existing row.
 */
export const LANGFUSE_HOME_DASHBOARD_ID = "langfuse-home-dashboard";

/**
 * Tabbed cards superseded by one preset per chart. They still render (their
 * first former tab, without a tab bar) on dashboards that reference them, but
 * are neither offered in the preset picker nor placed on the curated Home.
 */
const LEGACY_HOME_DASHBOARD_PRESET_IDS = [
  "home-traces-obs-time-series",
  "home-model-usage",
  "home-users",
  "home-generation-latency",
] as const;

/** Presets offered in the picker and placed on the curated Home. */
export const PLACEABLE_HOME_DASHBOARD_PRESET_IDS = [
  "home-traces",
  "home-model-costs",
  "home-scores-table",
  "home-traces-by-time",
  "home-observations-by-level",
  "home-cost-by-model",
  "home-cost-by-type",
  "home-usage-by-model",
  "home-usage-by-type",
  "home-user-cost",
  "home-user-trace-count",
  "home-latency-table-traces",
  "home-latency-table-generations",
  "home-latency-table-observations",
  "home-model-latency-p50",
  "home-model-latency-p75",
  "home-model-latency-p90",
  "home-model-latency-p95",
  "home-model-latency-p99",
  "home-chart-scores",
  "home-score-analytics",
] as const;

/** Every preset id a dashboard placement may reference. */
export const HOME_DASHBOARD_PRESET_IDS = [
  ...PLACEABLE_HOME_DASHBOARD_PRESET_IDS,
  ...LEGACY_HOME_DASHBOARD_PRESET_IDS,
] as const;

export type HomeDashboardPresetId = (typeof HOME_DASHBOARD_PRESET_IDS)[number];

const placement = (
  presetId: (typeof PLACEABLE_HOME_DASHBOARD_PRESET_IDS)[number],
  x: number,
  y: number,
  x_size: number,
  y_size: number,
) => ({
  type: "preset" as const,
  // Placement ids only need to be unique within the dashboard, so the
  // presetId doubles as a stable, readable placement id.
  id: presetId,
  presetId,
  x,
  y,
  x_size,
  y_size,
});

export const LANGFUSE_HOME_DASHBOARD_DEFINITION: DashboardDefinition = {
  widgets: [
    // Grid rows are 16:9-proportional to column width (see DashboardGrid), so
    // tiles grow with the viewport while the Home cards' content has fixed
    // minimum heights. Cards adapt to their tile (charts stretch to absorb
    // extra height; a too-short tile scrolls internally), so sizes below
    // target a comfortable content fit at typical ~1300–1500px grid widths
    // rather than the worst case. Below 1024px the grid stacks. (LFE-10813)
    // Row 1: overview tables
    placement("home-traces", 0, 0, 4, 5),
    placement("home-model-costs", 4, 0, 4, 5),
    placement("home-scores-table", 8, 0, 4, 5),
    // Charts that used to be tabs of one card sit three to a row, four grid
    // rows tall, to keep the page short. Tables keep five rows.
    // Row 2: activity and quality over time
    placement("home-traces-by-time", 0, 5, 4, 4),
    placement("home-observations-by-level", 4, 5, 4, 4),
    placement("home-chart-scores", 8, 5, 4, 4),
    // Rows 3-4: cost, token usage and users
    placement("home-cost-by-model", 0, 9, 4, 4),
    placement("home-cost-by-type", 4, 9, 4, 4),
    placement("home-usage-by-model", 8, 9, 4, 4),
    placement("home-usage-by-type", 0, 13, 4, 4),
    placement("home-user-cost", 4, 13, 4, 4),
    placement("home-user-trace-count", 8, 13, 4, 4),
    // Row 5: latency percentile tables
    placement("home-latency-table-traces", 0, 17, 4, 5),
    placement("home-latency-table-generations", 4, 17, 4, 5),
    placement("home-latency-table-observations", 8, 17, 4, 5),
    // Rows 6-7: model latency per percentile
    placement("home-model-latency-p50", 0, 22, 4, 4),
    placement("home-model-latency-p75", 4, 22, 4, 4),
    placement("home-model-latency-p90", 8, 22, 4, 4),
    placement("home-model-latency-p95", 0, 26, 6, 4),
    placement("home-model-latency-p99", 6, 26, 6, 4),
    // Row 8: full-width analytics
    placement("home-score-analytics", 0, 30, 12, 6),
  ],
};

export const LANGFUSE_HOME_DASHBOARD = {
  id: LANGFUSE_HOME_DASHBOARD_ID,
  name: "Langfuse Home",
  description:
    "Overview of traces, costs, scores, usage, and latencies in this project. Shown on the project home page.",
  definition: LANGFUSE_HOME_DASHBOARD_DEFINITION,
  filters: [],
  createdAt: "2026-07-06T00:00:00.000Z",
  updatedAt: "2026-11-30T14:00:00.000Z",
};
