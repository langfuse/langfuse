import { renderHook } from "@testing-library/react";
import { useNotebookMetricVisualization } from "./useNotebookMetricVisualization";

it("keeps distinct dimension tuples with the same display label", () => {
  const time_dimension = "2026-12-01T00:00:00.000Z";
  const { result } = renderHook(() =>
    useNotebookMetricVisualization({
      field: "count",
      label: "Count",
      dimensions: [{ field: "name" }, { field: "type" }],
      hasTimeDimension: true,
      kind: "line",
      rows: [
        { time_dimension, name: "A · type: B", type: "C", count: 12 },
        { time_dimension, name: "A", type: "B · type: C", count: 30 },
      ],
    }),
  );

  const chart = result.current;
  if (chart.type !== "line") throw new Error("Expected a line chart");
  expect(chart.series.map(({ label }) => label)).toEqual([
    "name: A · type: B · type: C",
    "name: A · type: B · type: C",
  ]);
  expect(
    Object.values(chart.data[0].values).sort((a, b) => Number(a) - Number(b)),
  ).toEqual([12, 30]);
});
