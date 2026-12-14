import { describe, expect, it } from "vitest";
import langfuseDashboards from "../../../packages/shared/src/features/dashboards/curated-dashboards.json";
import {
  curatedDashboardWidgets,
  selectCuratedDashboard,
} from "../../../packages/shared/src/features/dashboards/curatedDashboards";
import { widgetDefinitionSaveSchema } from "../../../packages/shared/src/features/dashboards/widgetDefinition";
import { LANGFUSE_HOME_DASHBOARD } from "@langfuse/shared";
import { env } from "../../../packages/shared/src/env";
import {
  projectedWidget,
  validatedWidgetProjection,
} from "../../../packages/shared/src/server/services/DashboardService/widget-definition-storage";
import {
  getCuratedWidget,
  resolveCuratedDashboard,
} from "../../../packages/shared/src/server/services/DashboardService/curated-dashboard";
import { DashboardDomainSchema } from "../../../packages/shared/src/server/services/DashboardService/types";

describe("langfuse template dashboards", () => {
  it("selects valid managed charts on both read paths and preserves project copies", () => {
    const definitions = new Map(
      curatedDashboardWidgets.map((widget) => [widget.id, widget.definition]),
    );
    for (const widget of curatedDashboardWidgets) {
      expect(
        widgetDefinitionSaveSchema.safeParse(widget.definition),
        widget.id,
      ).toMatchObject({ success: true });
    }
    for (const dashboard of [
      ...langfuseDashboards.dashboards,
      { ...LANGFUSE_HOME_DASHBOARD, owner: "LANGFUSE" },
    ]) {
      for (const isV4 of [false, true]) {
        for (const includeBillableUnits of [false, true]) {
          const current = selectCuratedDashboard(
            dashboard,
            isV4,
            includeBillableUnits,
          );
          expect(current.id).toBe(dashboard.id);
          expect(
            current.definition.widgets.every(
              (placement) => placement.type === "widget",
            ),
          ).toBe(true);
          expect(
            current.definition.widgets.some(
              (placement) =>
                placement.type === "widget" &&
                definitions.get(placement.widgetId)?.kind === "markdown",
            ),
          ).toBe(true);
          for (const placement of current.definition.widgets) {
            if (placement.type === "widget")
              expect(definitions.has(placement.widgetId)).toBe(true);
          }
          if (dashboard.id === LANGFUSE_HOME_DASHBOARD.id) {
            const traces = current.definition.widgets
              .flatMap((placement) =>
                placement.type === "widget"
                  ? [definitions.get(placement.widgetId)]
                  : [],
              )
              .find((definition) => definition?.config.title === "Traces");
            expect(traces).toMatchObject({
              kind: "multiQuery",
              config: {
                queries: [
                  isV4
                    ? {
                        view: "observations",
                        metrics: [{ measure: "traceId", aggregation: "uniq" }],
                      }
                    : {
                        view: "traces",
                        metrics: [{ measure: "count", aggregation: "count" }],
                      },
                ],
              },
            });
          }
          const projectCopy = { ...dashboard, owner: "PROJECT" };
          expect(
            selectCuratedDashboard(projectCopy, isV4, includeBillableUnits),
          ).toBe(projectCopy);
        }
      }
    }
  });

  it("gates Usage Management billable-units and facet summary cards on non-legacy write mode", () => {
    const rawUsage = langfuseDashboards.dashboards.find(
      (dashboard) => dashboard.id === "cmawln8k700xqad07000k1q8b",
    )!;
    const usageDashboard = DashboardDomainSchema.parse({
      ...rawUsage,
      createdAt: new Date(rawUsage.createdAt),
      updatedAt: new Date(rawUsage.updatedAt),
    });
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    try {
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      const legacy = resolveCuratedDashboard(usageDashboard, false);
      const legacyWidgets = legacy.definition.widgets.map((placement) => {
        if (placement.type !== "widget") throw new Error("Expected widget");
        return getCuratedWidget(placement.widgetId);
      });
      expect(legacyWidgets.every((widget) => widget !== null)).toBe(true);
      expect(
        legacyWidgets.some((widget) => widget?.view === "BILLABLE_UNITS"),
      ).toBe(false);

      env.LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
      const resolved = resolveCuratedDashboard(usageDashboard, true);
      const resolvedWidgets = resolved.definition.widgets.map((placement) => {
        if (placement.type !== "widget") throw new Error("Expected widget");
        return getCuratedWidget(placement.widgetId);
      });
      expect(resolvedWidgets.every((widget) => widget !== null)).toBe(true);
      const billableWidgets = resolvedWidgets.filter(
        (widget) => widget?.view === "BILLABLE_UNITS",
      );
      expect(billableWidgets).toHaveLength(4);
      const facetSummaryWidgets = billableWidgets.filter((widget) =>
        widget?.filters.some(
          (filter) =>
            filter.column === "unitType" &&
            filter.type === "stringOptions" &&
            filter.value.includes("topic_facet_summary"),
        ),
      );
      expect(facetSummaryWidgets).toHaveLength(2);
      // Preserves all existing legacy entity-view widgets alongside billable units.
      const resolvedIds = new Set(
        resolved.definition.widgets.map((placement) =>
          placement.type === "widget" ? placement.widgetId : placement.id,
        ),
      );
      for (const placement of legacy.definition.widgets) {
        if (placement.type === "widget") {
          expect(resolvedIds.has(placement.widgetId)).toBe(true);
        }
      }
    } finally {
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    }
  });

  it("projects curated definitions independently of the deployment write mode", () => {
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    env.LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
    try {
      const definition = widgetDefinitionSaveSchema.parse({
        schemaVersion: 1,
        kind: "multiQuery",
        config: {
          title: "Experiments",
          description: "",
          queries: [
            {
              id: "a",
              label: "Experiments",
              view: "observations",
              metrics: [
                { id: "count", measure: "count", aggregation: "count" },
              ],
              dimensions: [{ field: "experimentName" }],
              filters: [],
            },
          ],
          display: { chartType: "HORIZONTAL_BAR", showValueLabels: true },
        },
      });
      expect(() => validatedWidgetProjection(definition)).toThrow(
        "current deployment only supports legacy widget queries",
      );
      expect(projectedWidget(definition)).toMatchObject({
        minVersion: 2,
        chartConfig: { type: "HORIZONTAL_BAR", show_value_labels: true },
      });
      expect(
        projectedWidget(
          widgetDefinitionSaveSchema.parse({
            schemaVersion: 1,
            kind: "markdown",
            config: { title: "", content: "## Traffic" },
          }),
        ),
      ).toMatchObject({
        name: "Traffic",
        description:
          "Text widget; upgrade to view formatted content.\n\n## Traffic",
      });
      for (const widget of curatedDashboardWidgets) {
        expect(
          () => projectedWidget(widget.definition),
          widget.id,
        ).not.toThrow();
      }
    } finally {
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    }
  });

  it("ranks Top 20 Called Tools by per-tool invocations, not observation count", () => {
    const widget = langfuseDashboards.widgets.find(
      (entry) => entry.name === "Top 20 Called Tools",
    );

    expect(widget).toMatchObject({
      view: "OBSERVATIONS",
      dimensions: [{ field: "calledToolNames" }],
      metrics: [{ agg: "sum", measure: "toolCallInvocations" }],
    });
    expect(widget?.description).not.toMatch(/observations that called/i);
  });
});
