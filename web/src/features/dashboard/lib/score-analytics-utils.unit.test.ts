import { describe, expect, it } from "vitest";
import { type DatabaseRow } from "@/src/server/api/services/sqlInterface";
import {
  createHistogramData,
  transformCategoricalScoresToChartData,
} from "@/src/features/dashboard/lib/score-analytics-utils";

const rows = (values: number[]): DatabaseRow[] =>
  values.map((value) => ({ value }) as unknown as DatabaseRow);

describe("createHistogramData", () => {
  it("bins values by their raw magnitude, not a 2-decimal rounding of them", () => {
    // 0.146 belongs in [0.14, 0.15). The previous implementation rounded values
    // to 2 decimals before binning, so 0.146 -> 0.15 landed in the next bin.
    const { chartData } = createHistogramData(rows([0.14, 0.146, 0.16]), 2, 10);

    expect(chartData).toHaveLength(2);
    expect(chartData[0]).toMatchObject({ binLabel: "[0.14, 0.15]", count: 2 });
    expect(chartData[1]).toMatchObject({ binLabel: "[0.15, 0.16]", count: 1 });
  });

  it("does not push a value into a bucket whose range excludes it", () => {
    // Regression for the reported symptom: a score of 0.857 was counted in the
    // "[0.86, 1]" bucket. It must land in the bucket that actually contains it.
    const { chartData } = createHistogramData(rows([0, 0.857, 0.86, 1]), 7, 7);

    const topBin = chartData[chartData.length - 1];
    expect(topBin.binLabel).toBe("[0.86, 1]");
    expect(topBin.count).toBe(2); // 0.86 and 1.0 — NOT 0.857

    const bin = chartData[5];
    expect(bin.binLabel).toBe("[0.71, 0.86]");
    expect(bin.count).toBe(1); // 0.857
  });

  it("preserves the total count across all bins", () => {
    const values = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.99, 0.05, 0.5, 0.95];
    const { chartData } = createHistogramData(rows(values));
    const total = chartData.reduce((sum, bin) => sum + bin.count, 0);
    expect(total).toBe(values.length);
  });

  it("does not emit degenerate zero-width labels for narrow ranges", () => {
    const { chartData } = createHistogramData(
      rows([0.801, 0.803, 0.811, 0.822, 0.828, 0.834, 0.841, 0.849]),
    );
    for (const bin of chartData) {
      const [lo, hi] = bin.binLabel
        .replace(/[[\]]/g, "")
        .split(",")
        .map((s) => parseFloat(s));
      expect(hi).toBeGreaterThan(lo); // never "[0.85, 0.85]"
    }
  });

  it("handles identical values as a single populated bin", () => {
    const { chartData } = createHistogramData(rows([0.5, 0.5, 0.5]));
    expect(chartData).toHaveLength(1);
    expect(chartData[0].count).toBe(3);
  });

  it("returns empty data for no values", () => {
    expect(createHistogramData(rows([]))).toEqual({
      chartData: [],
      chartLabels: [],
    });
  });
});

describe("transformCategoricalScoresToChartData", () => {
  it("sums the counts of every time bucket that falls on the same day", () => {
    // A one-day range is queried in hourly buckets, but bars are labelled by
    // day, so several buckets share a label and their counts must add up.
    const hourly = (hour: number, scoreValue: string, count: number) =>
      ({
        time_dimension: new Date(2026, 6, 1, hour).toISOString(),
        scoreValue,
        count,
      }) as unknown as DatabaseRow;

    const { chartData } = transformCategoricalScoresToChartData(
      [
        hourly(9, "good", 3),
        hourly(9, "bad", 1),
        hourly(10, "good", 4),
        hourly(11, "bad", 2),
      ],
      "time_dimension",
      "last1Day",
    );

    expect(chartData).toEqual([{ binLabel: "7/1/26", good: 7, bad: 3 }]);
  });

  it("counts categories named like Object.prototype members", () => {
    // Score values are user-defined, so a label can be "constructor". Reading
    // the running total must not pick up the inherited member of that name.
    const row = (hour: number, scoreValue: string, count: number) =>
      ({
        time_dimension: new Date(2026, 6, 1, hour).toISOString(),
        scoreValue,
        count,
      }) as unknown as DatabaseRow;
    const data = [
      row(9, "constructor", 3),
      row(10, "constructor", 4),
      row(9, "__proto__", 2),
      row(10, "__proto__", 5),
    ];

    for (const agg of ["last1Day", undefined] as const) {
      const { chartData } = transformCategoricalScoresToChartData(
        data,
        "time_dimension",
        agg,
      );
      // Entries list own keys only; an object literal would set the prototype.
      expect(Object.entries(chartData[0])).toEqual([
        ["constructor", 7],
        ["__proto__", 7],
        ["binLabel", agg ? "7/1/26" : "Aggregation"],
      ]);
    }
  });
});
