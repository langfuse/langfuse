import { renderHook } from "@testing-library/react";
import { useVerticalBarChartTimeSeries } from "./useVerticalBarChartTimeSeries";
import { seriesColor, seriesFillColor } from "./seriesColors";

it("maps a line onto the bar buckets and lets a config colour replace the palette slot", () => {
  const { result } = renderHook(() =>
    useVerticalBarChartTimeSeries({
      data: [
        { time_dimension: "2026-11-01 00:00:00", dimension: "ok", metric: 4 },
        { time_dimension: "2026-11-01 00:00:00", dimension: "bad", metric: 1 },
        { time_dimension: "2026-11-02 00:00:00", dimension: "ok", metric: 2 },
      ],
      config: {
        ok: { theme: { light: "blue", dark: "blue" } },
        bad: { color: "red" },
      },
      missingValue: "zero",
      line: {
        label: "Total",
        data: [
          {
            time_dimension: "2026-11-01T00:00:00.000Z",
            dimension: undefined,
            metric: 9,
          },
        ],
      },
    }),
  );
  const { series, line } = result.current.visualization;
  expect(series.map((item) => item.color)).toEqual([seriesFillColor(0), "red"]);
  expect(line).toEqual({
    label: "Total",
    color: seriesColor(1),
    values: { "2026-11-01 00:00:00": 9, "2026-11-02 00:00:00": 0 },
  });
});
