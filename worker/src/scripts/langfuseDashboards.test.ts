import { describe, expect, it } from "vitest";
import langfuseDashboards from "../../../packages/shared/src/features/dashboards/curated-dashboards.json";
import {
  curatedDashboardWidgets,
  selectCuratedDashboard,
} from "../../../packages/shared/src/features/dashboards/curatedDashboards";
import { widgetDefinitionSaveSchema } from "../../../packages/shared/src/features/dashboards/widgetDefinition";
import { LANGFUSE_HOME_DASHBOARD } from "@langfuse/shared";

describe("langfuse template dashboards", () => {
  it("publishes valid independent charts and section notes for every flagged managed dashboard", () => {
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
        const current = selectCuratedDashboard(dashboard, true, isV4);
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
        expect(selectCuratedDashboard(dashboard, false, isV4)).toBe(dashboard);
      }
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
