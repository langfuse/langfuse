import { pickHomeWidgets } from "./pickHomeWidgets";

describe("pickHomeWidgets", () => {
  it("shows the Home charts when no dashboard could be read", () => {
    const widgets = pickHomeWidgets([], "langfuse-chart-home-v4-");

    expect(widgets.map((widget) => widget.id)).toEqual([
      "langfuse-chart-home-v4-model-cost-share",
      "langfuse-chart-home-v4-trace-names",
      "langfuse-chart-home-v4-user-cost",
      "langfuse-chart-home-v4-trace-cost",
      "langfuse-chart-home-v4-observation-types",
      "langfuse-chart-cmtdm68000006ad07dzdb73zw-cmtdm68000003ad07afj8ag4o",
    ]);
  });
});
