// @vitest-environment node

import { describe, expect, it } from "vitest";
import { fillTimeSeriesGaps } from "./fill-time-series-gaps";

describe("fillTimeSeriesGaps", () => {
  it("fills trailing single-unit buckets up to the end of the range", () => {
    const result = fillTimeSeriesGaps(
      [
        {
          timestamp: new Date(2026, 0, 1, 12),
          avg1: 0.5,
          count: 2,
        },
      ],
      new Date(2026, 0, 1, 12),
      new Date(2026, 0, 4, 12),
      { count: 1, unit: "day" },
    );

    expect(result).toHaveLength(4);
    expect(result.map((row) => row.avg1)).toEqual([0.5, null, null, null]);
    expect(result.map((row) => row.count)).toEqual([2, null, null, null]);
  });

  it("stops weekly buckets at the Monday containing the range end", () => {
    const result = fillTimeSeriesGaps(
      [
        { timestamp: new Date(2026, 0, 5), count: 2 },
        { timestamp: new Date(2026, 0, 26), count: 9 },
      ],
      new Date(2026, 0, 6),
      new Date(2026, 0, 21),
      { count: 7, unit: "day" },
    );

    expect(result).toEqual([
      { timestamp: new Date(2026, 0, 5), count: 2 },
      { timestamp: new Date(2026, 0, 12), count: null },
      { timestamp: new Date(2026, 0, 19), count: null },
    ]);
  });
});
