import { describe, expect, it } from "vitest";
import {
  agentCostText,
  agentDashboardFilters,
  activityValues,
  agentDrilldownFilters,
} from "./agentQueries";

describe("agent activity buckets", () => {
  it("keeps UTC bucket positions across ClickHouse, ISO and epoch timestamps", () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      expect(
        activityValues(
          [
            { time_dimension: "2026-12-08 10:00:00.000000", count_count: 5 },
            { time_dimension: "2026-12-08T10:01:00Z", count_count: 7 },
            {
              time_dimension: Date.parse("2026-12-08T10:03:00Z"),
              count_count: 9,
            },
          ],
          {
            from: new Date("2026-12-08T10:00:00Z"),
            to: new Date("2026-12-08T10:03:00Z"),
          },
        ),
      ).toEqual([5, 7, 0, 9]);
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});

it("keeps drilldowns on the source observation type without dropping ordinary filters", () => {
  const level = {
    column: "level",
    type: "stringOptions",
    operator: "any of",
    value: ["DEFAULT"],
  } as const;
  const filters = [{ ...level, value: [...level.value] }];
  const tool = agentDrilldownFilters(filters, "tool", "web_search");
  expect(agentDashboardFilters(tool, "tool")).toEqual(filters);
  expect(agentDashboardFilters(tool, undefined)).toEqual(tool);
  expect(tool).toMatchObject([
    level,
    { column: "type", value: ["TOOL"] },
    { column: "name", value: ["web_search"] },
  ]);
  expect(agentDrilldownFilters(tool, "tool", "web_search")).toEqual(filters);
  const model = agentDrilldownFilters(filters, "model", "model-a");
  expect(agentDrilldownFilters(tool, "model", "model-a")).toEqual(model);
  expect(agentDrilldownFilters(model, "tool", "web_search")).toEqual(tool);
  expect(model).toMatchObject([
    level,
    { column: "type", value: ["GENERATION"] },
    { column: "providedModelName", value: ["model-a"] },
  ]);
});

describe("agent card cost text", () => {
  it("says No cost only once the rows arrived without a priced one", () => {
    expect(agentCostText(undefined)).toBeNull();
    expect(agentCostText([])).toBe("No cost");
    expect(agentCostText([{ costType: "input", sum_costByType: 2 }])).toBe(
      "No cost",
    );
    expect(agentCostText([{ costType: "total", sum_costByType: 0 }])).toBe(
      "$0.00",
    );
  });
});
