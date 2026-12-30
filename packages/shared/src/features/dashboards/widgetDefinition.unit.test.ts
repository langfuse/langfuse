import { describe, expect, it } from "vitest";
import {
  toEditableWidgetDefinition,
  toWidgetDefinition,
  widgetDefinitionSchema,
  widgetDefinitionSaveSchema,
} from "./widgetDefinition";

const classic = {
  name: "Cost",
  description: "",
  view: "OBSERVATIONS",
  metrics: [{ measure: "totalCost", agg: "sum" }],
  dimensions: [],
  filters: [],
  chartType: "NUMBER",
};

describe("saved widget definitions", () => {
  it("adapts a classic widget into the current editable format", () => {
    const saved = toWidgetDefinition(classic);
    expect(saved).toMatchObject({
      schemaVersion: 1,
      kind: "multiQuery",
      config: {
        queries: [{ metrics: [{ measure: "totalCost", aggregation: "sum" }] }],
      },
    });
    expect(widgetDefinitionSaveSchema.parse(saved)).toEqual(saved);
    expect(toWidgetDefinition({ ...classic, definition: saved })).toEqual(
      saved,
    );
    const thresholds = [
      {
        value: 0.75,
        operator: "LT" as const,
        color: "amber",
        label: "Warning",
      },
      { value: 0.6, operator: "LT" as const, color: "red", label: "Critical" },
    ];
    expect(
      toWidgetDefinition({
        ...classic,
        chartConfig: { type: "NUMBER", thresholds },
      }),
    ).toMatchObject({ config: { display: { thresholds } } });
    expect(
      toWidgetDefinition({
        ...classic,
        chartType: "LINE_TIME_SERIES",
        chartConfig: { type: "LINE_TIME_SERIES", yScale: "log" },
      }),
    ).toMatchObject({
      config: { display: { chartType: "LINE_TIME_SERIES", yScale: "log" } },
    });
  });

  it("uses one schema generation for every kind and rejects unknown contracts", () => {
    const chart = {
      ...toWidgetDefinition(classic),
      schemaVersion: 1,
    };
    const markdown = {
      schemaVersion: 1,
      kind: "markdown",
      config: { title: "", content: "## Quality" },
    };
    for (const definition of [chart, markdown]) {
      expect(widgetDefinitionSchema.parse(definition)).toEqual(definition);
      expect(widgetDefinitionSaveSchema.parse(definition)).toEqual(definition);
      expect(
        toEditableWidgetDefinition(widgetDefinitionSchema.parse(definition)),
      ).toEqual(definition);
      expect(
        widgetDefinitionSchema.safeParse({ ...definition, schemaVersion: 2 })
          .success,
      ).toBe(false);
      const { schemaVersion: _schemaVersion, ...withoutVersion } = definition;
      expect(widgetDefinitionSchema.safeParse(withoutVersion).success).toBe(
        false,
      );
      expect(
        widgetDefinitionSchema.safeParse({ ...definition, kind: "unknown" })
          .success,
      ).toBe(false);
    }
  });

  it("opens queries with a retired measure or a broken formula so they can be repaired", () => {
    const saved = toWidgetDefinition(classic);
    if (saved.kind !== "multiQuery") throw new Error("Expected a chart");
    const tab = saved.config;
    const source = tab.queries[0]!;
    const metric = source.metrics[0]!;
    metric.measure = "retiredCost";
    tab.formulas = [
      {
        id: "ratio",
        label: "Ratio",
        expression: "missing.metric",
        format: "number",
      },
    ];
    expect(widgetDefinitionSchema.parse(saved)).toEqual(saved);
    const invalid = widgetDefinitionSaveSchema.safeParse(saved);
    expect(invalid.error?.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        ["config", "queries", 0, "metrics", 0, "measure"],
        ["config", "formulas", 0, "expression"],
      ]),
    );
    metric.measure = "totalCost";
    tab.formulas[0]!.expression = "a.m0 / a.m0";
    expect(widgetDefinitionSaveSchema.parse(saved)).toEqual(saved);
  });
});
