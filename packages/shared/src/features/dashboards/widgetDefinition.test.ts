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
      version: 2,
      kind: "multiQuery",
      config: {
        queries: [{ metrics: [{ measure: "totalCost", aggregation: "sum" }] }],
      },
    });
    expect(widgetDefinitionSaveSchema.parse(saved)).toEqual(saved);
    expect(toWidgetDefinition({ ...classic, definition: saved })).toEqual(
      saved,
    );
    expect(
      widgetDefinitionSchema.safeParse({ ...saved, version: 99 }).success,
    ).toBe(false);
  });

  it("retains every prerelease chart on read and rejects writing the tabbed format", () => {
    const current = toWidgetDefinition(classic);
    if (current.kind !== "multiQuery" || current.version !== 2)
      throw new Error("Expected current chart");
    const legacy = {
      version: 1,
      kind: "multiQuery",
      config: {
        title: "Old charts",
        description: "",
        tabs: ["Cost", "Other cost"].map((label, i) => ({
          ...current.config,
          id: `chart${i}`,
          label,
        })),
      },
    };
    const saved = widgetDefinitionSchema.parse(legacy);
    if (saved.kind !== "multiQuery" || saved.version !== 1)
      throw new Error("Expected legacy chart");
    expect(saved.config.tabs.map((chart) => chart.label)).toEqual([
      "Cost",
      "Other cost",
    ]);
    expect(widgetDefinitionSaveSchema.safeParse(legacy).success).toBe(false);
    expect(() => toEditableWidgetDefinition(saved)).toThrow(
      "Convert this widget to separate charts",
    );
    expect(
      toEditableWidgetDefinition({
        ...saved,
        config: { ...saved.config, tabs: [saved.config.tabs[0]!] },
      }),
    ).toEqual({
      ...current,
      config: { ...current.config, title: "Old charts" },
    });
  });

  it("opens queries with a retired measure or a broken formula so they can be repaired", () => {
    const saved = toWidgetDefinition(classic);
    if (saved.kind !== "multiQuery") throw new Error("Expected a chart");
    if (saved.version !== 2) throw new Error("Expected current chart");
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
