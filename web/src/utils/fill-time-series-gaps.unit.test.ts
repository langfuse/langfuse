import { describe, expect, it } from "vitest";
import { fillTimeSeriesGaps } from "./fill-time-series-gaps";

describe("fillTimeSeriesGaps", () => {
  it("fills trailing numeric buckets through the requested end boundary", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-01-01T03:30:00.000Z");
    const first = { timestamp: from, avg1: 1, avg2: null, count: 1 };

    expect(
      fillTimeSeriesGaps([first], from, to, { count: 1, unit: "hour" }),
    ).toEqual([
      first,
      ...[1, 2, 3].map((hour) => ({
        timestamp: new Date(from.getTime() + hour * 60 * 60 * 1000),
        avg1: null,
        avg2: null,
        count: null,
      })),
    ]);
  });
});
