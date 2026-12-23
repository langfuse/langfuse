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
        const current = selectCuratedDashboard(dashboard, isV4);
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
        expect(selectCuratedDashboard(projectCopy, isV4)).toBe(projectCopy);
      }
    }
  });

  it("fills all twelve columns of every managed dashboard row", () => {
    for (const dashboard of [
      ...langfuseDashboards.dashboards,
      { ...LANGFUSE_HOME_DASHBOARD, owner: "LANGFUSE" },
    ]) {
      for (const isV4 of [false, true]) {
        const rowWidths = new Map<number, number>();
        for (const { y, x_size } of selectCuratedDashboard(dashboard, isV4)
          .definition.widgets) {
          rowWidths.set(y, (rowWidths.get(y) ?? 0) + x_size);
        }
        expect(
          [...rowWidths].filter(([, width]) => width !== 12),
          `${dashboard.name} ${isV4 ? "v4" : "v3"}`,
        ).toEqual([]);
      }
    }
  });

  it.each([
    { isV4: false, titles: ["Observations", "Traces"], width: 6 },
    {
      isV4: true,
      titles: ["Observations", "Traces", "Users", "Sessions"],
      width: 3,
    },
  ])(
    "lays out the Home Traffic number tiles (v4: $isV4)",
    ({ isV4, titles, width }) => {
      const home = selectCuratedDashboard(
        { ...LANGFUSE_HOME_DASHBOARD, owner: "LANGFUSE" },
        isV4,
      );
      const tiles = home.definition.widgets.flatMap((placement) => {
        if (placement.type !== "widget") return [];
        const definition = getCuratedWidget(placement.widgetId)?.definition;
        return definition?.kind === "multiQuery" &&
          definition.config.display.chartType === "NUMBER"
          ? [
              {
                title: definition.config.title,
                x: placement.x,
                y: placement.y,
                width: placement.x_size,
              },
            ]
          : [];
      });
      expect(tiles).toEqual(
        titles.map((title, index) => ({
          title,
          x: index * width,
          y: 2,
          width,
        })),
      );
    },
  );

  it("includes Usage Management billable-units cards in a 4+8 row on v4 only", () => {
    const rawUsage = langfuseDashboards.dashboards.find((dashboard) =>
      dashboard.name.includes("Usage"),
    )!;
    const usageDashboard = DashboardDomainSchema.parse({
      ...rawUsage,
      createdAt: new Date(rawUsage.createdAt),
      updatedAt: new Date(rawUsage.updatedAt),
    });

    const v3 = resolveCuratedDashboard(usageDashboard, false);
    const v3Widgets = v3.definition.widgets.map((placement) => {
      if (placement.type !== "widget") throw new Error("Expected widget");
      return getCuratedWidget(placement.widgetId);
    });
    expect(v3Widgets.every((widget) => widget !== null)).toBe(true);
    expect(v3Widgets.some((widget) => widget?.view === "BILLABLE_UNITS")).toBe(
      false,
    );

    const v4 = resolveCuratedDashboard(usageDashboard, true);
    const v4Entries = v4.definition.widgets.map((placement) => {
      if (placement.type !== "widget") throw new Error("Expected widget");
      return { placement, widget: getCuratedWidget(placement.widgetId) };
    });
    expect(v4Entries.every(({ widget }) => widget !== null)).toBe(true);
    const billableEntries = v4Entries.filter(
      ({ widget }) => widget?.view === "BILLABLE_UNITS",
    );
    expect(billableEntries).toHaveLength(2);
    expect(
      billableEntries.map(({ placement, widget }) => ({
        name: widget?.name,
        x: placement.x,
        x_size: placement.x_size,
        y_size: placement.y_size,
        dimensions: widget?.dimensions,
      })),
    ).toEqual([
      {
        name: "Total billable units",
        x: 0,
        x_size: 4,
        y_size: 4,
        dimensions: [],
      },
      {
        name: "Billable units by type",
        x: 4,
        x_size: 8,
        y_size: 4,
        dimensions: [{ field: "unitType" }],
      },
    ]);
    const v4Ids = new Set(
      v4.definition.widgets.map((placement) =>
        placement.type === "widget" ? placement.widgetId : placement.id,
      ),
    );
    for (const placement of v3.definition.widgets) {
      if (placement.type === "widget") {
        expect(v4Ids.has(placement.widgetId)).toBe(true);
      }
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
        projectedWidget({
          ...definition,
          config: {
            ...definition.config,
            display: { chartType: "LINE_TIME_SERIES", yScale: "log" },
          },
        }).chartConfig,
      ).toMatchObject({ type: "LINE_TIME_SERIES", yScale: "log" });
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
