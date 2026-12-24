import { type DashboardPlacement } from "@/src/features/widgets/components/DashboardGrid";

type Pick = {
  key: string;
  fallback?: string;
  fromDashboard?: string;
  /** Grid columns out of 12; the card beside it takes the rest of the row. */
  columns?: number;
};

const PIE_COLUMNS = 4;
const AGENT_DASHBOARD_ID = "cmtdm68000006ad07dzdb73zw";

/**
 * The widgets shown under Home's numbers, by the end of their id. A pick the
 * Home dashboard does not place is a Home-only chart; `fallback` names the
 * dashboard widget shown when that chart cannot be addressed, `fromDashboard`
 * another Langfuse dashboard that owns the chart.
 */
const PICKED_WIDGETS: Pick[] = [
  { key: "model-cost-share", fallback: "model-cost", columns: PIE_COLUMNS },
  { key: "trace-names" },
  { key: "user-cost" },
  { key: "trace-cost" },
  { key: "observation-types", columns: PIE_COLUMNS },
  { key: "cmtdm68000003ad07afj8ag4o", fromDashboard: AGENT_DASHBOARD_ID },
];
const HOME_WIDGET_ID_PREFIX = /^langfuse-chart-home-v\d+-/;
const GRID_COLUMNS = 12;
const WIDGET_ROWS = 4;

/**
 * The picked widgets, two per row; a dashboard without them shows its first
 * four. `homeChartPrefix` addresses the Home charts by id when no dashboard
 * was read.
 */
export function pickHomeWidgets(
  widgets: DashboardPlacement[],
  homeChartPrefix?: string,
): DashboardPlacement[] {
  const placed = (key: string) =>
    widgets.find((widget) => widget.id.endsWith(`-${key}`));
  const template = widgets.find(
    (widget) =>
      widget.type === "widget" && HOME_WIDGET_ID_PREFIX.test(widget.id),
  );
  const prefix =
    template?.id.match(HOME_WIDGET_ID_PREFIX)?.[0] ?? homeChartPrefix;
  const unplaced = homeChartPrefix
    ? { type: "widget" as const, x: 0, y: 0, x_size: 0, y_size: 0 }
    : undefined;
  const blank = template?.type === "widget" ? template : unplaced;
  const picked = PICKED_WIDGETS.flatMap(
    ({ key, fallback, fromDashboard, columns }) => {
      const widget = fromDashboard ? undefined : placed(key);
      if (widget) return [{ widget, columns }];
      const idPrefix = fromDashboard
        ? `langfuse-chart-${fromDashboard}-`
        : prefix;
      if (blank && idPrefix) {
        const id = `${idPrefix}${key}`;
        return [{ widget: { ...blank, id, widgetId: id }, columns }];
      }
      const fallbackWidget = fallback ? placed(fallback) : undefined;
      return fallbackWidget ? [{ widget: fallbackWidget }] : [];
    },
  );
  const shown: { widget: DashboardPlacement; columns?: number }[] =
    picked.length > 0
      ? picked
      : widgets.slice(0, 4).map((widget) => ({ widget }));
  return shown.map(({ widget, columns }, index) => {
    const neighbour = shown[index % 2 === 0 ? index + 1 : index - 1];
    const width =
      columns ??
      (neighbour?.columns
        ? GRID_COLUMNS - neighbour.columns
        : GRID_COLUMNS / 2);
    return {
      ...widget,
      x: index % 2 === 0 ? 0 : GRID_COLUMNS - width,
      y: Math.floor(index / 2) * WIDGET_ROWS,
      x_size: width,
      y_size: WIDGET_ROWS,
    };
  });
}
