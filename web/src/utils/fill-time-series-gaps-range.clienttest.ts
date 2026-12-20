// @vitest-environment node

import { describe, expect, it } from "vitest";
import { fillTimeSeriesGaps } from "./fill-time-series-gaps";

describe("fillTimeSeriesGaps", () => {
  it("fills trailing single-unit buckets up to the end of the range", () => {
    const result = fillTimeSeriesGaps(
      [
        {
          timestamp: new Date(2026, 0, 1, 12),
          avg1: 0.5 as number | null,
          avg2: null as number | null,
          count: 2,
        },
      ],
      new Date(2026, 0, 1, 12),
      new Date(2026, 0, 4, 12),
      { count: 1, unit: "day" },
    );

    expect(result).toHaveLength(4);
    expect(result.map((row) => row.avg1)).toEqual([0.5, null, null, null]);
  });
});
