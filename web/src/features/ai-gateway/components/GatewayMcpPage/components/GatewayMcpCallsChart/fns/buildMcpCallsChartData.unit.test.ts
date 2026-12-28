import { describe, expect, it } from "vitest";

import { buildMcpCallsChartData } from "./buildMcpCallsChartData";

describe("buildMcpCallsChartData", () => {
  it("returns empty data when there are no calls or only WITH FILL zeros", () => {
    expect(
      buildMcpCallsChartData({
        groupByServer: false,
        points: [],
      }),
    ).toEqual({ data: [], config: {} });

    expect(
      buildMcpCallsChartData({
        groupByServer: false,
        points: [
          { timeDimension: "2026-12-01", count: 0 },
          { timeDimension: "2026-12-02", count: 0 },
        ],
      }),
    ).toEqual({ data: [], config: {} });
  });

  it("maps ClickHouse WITH FILL buckets in total mode", () => {
    const result = buildMcpCallsChartData({
      groupByServer: false,
      points: [
        { timeDimension: "2026-12-01", count: 0 },
        { timeDimension: "2026-12-02", count: 14 },
        { timeDimension: "2026-12-03", count: 0 },
      ],
    });
    expect(result.data).toEqual([
      { time_dimension: "2026-12-01", dimension: "calls", metric: 0 },
      { time_dimension: "2026-12-02", dimension: "calls", metric: 14 },
      { time_dimension: "2026-12-03", dimension: "calls", metric: 0 },
    ]);
    expect(result.config).toEqual({ calls: { label: "Calls" } });
  });

  it("maps server series labels and keeps WITH FILL markers on the axis in breakdown mode", () => {
    const result = buildMcpCallsChartData({
      groupByServer: true,
      points: [
        { timeDimension: "2026-12-01", serverId: undefined, count: 0 },
        { timeDimension: "2026-12-02", serverId: "srv-1", count: 8 },
        { timeDimension: "2026-12-02", serverId: "srv-2", count: 3 },
        { timeDimension: "2026-12-03", serverId: undefined, count: 0 },
      ],
      labels: new Map([
        ["srv-1", "github"],
        ["srv-2", "context7"],
      ]),
    });
    expect(result.data).toEqual([
      { time_dimension: "2026-12-01", dimension: undefined, metric: null },
      { time_dimension: "2026-12-02", dimension: "srv-1", metric: 8 },
      { time_dimension: "2026-12-02", dimension: "srv-2", metric: 3 },
      { time_dimension: "2026-12-03", dimension: undefined, metric: null },
    ]);
    expect(result.config).toEqual({
      "srv-1": { label: "github" },
      "srv-2": { label: "context7" },
    });
  });
});
