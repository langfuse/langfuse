import { entitlementAccess, type FilterState } from "@langfuse/shared";
import { clampFilterToDataAccess } from "@/src/features/dashboard/server/clampFilterToDataAccess";

const now = new Date("2026-12-09T12:00:00.000Z");
const daysAgo = (days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
type Condition = FilterState[number];
const hobbyDays =
  entitlementAccess["cloud:hobby"].entitlementLimits["data-access-days"];

const yearFilter: FilterState = [
  {
    column: "startTime",
    type: "datetime",
    operator: ">=",
    value: daysAgo(365),
  },
  { column: "startTime", type: "datetime", operator: "<=", value: now },
  { column: "name", type: "string", operator: "=", value: "chat" },
];

describe("clampFilterToDataAccess", () => {
  it("moves a Hobby filter's lower time bound up to the plan's history", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    expect(
      clampFilterToDataAccess(yearFilter, "cloud:hobby", "startTime", now),
    ).toEqual([
      { ...yearFilter[0], value: daysAgo(hobbyDays) },
      yearFilter[1],
      yearFilter[2],
    ]);
  });

  it("leaves the filter as it is on a plan that keeps the range", () => {
    expect(
      clampFilterToDataAccess(yearFilter, "cloud:pro", "startTime", now),
    ).toEqual(yearFilter);
  });

  it("shows the history up to now for a range that ends before it", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    const bound = (operator: ">=" | "<=", value: Date): Condition => ({
      column: "startTime",
      type: "datetime",
      operator,
      value,
    });
    expect(
      clampFilterToDataAccess(
        [bound(">=", daysAgo(200)), bound("<=", daysAgo(100))],
        "cloud:hobby",
        "startTime",
        now,
      ),
    ).toEqual([bound(">=", daysAgo(hobbyDays)), bound("<=", now)]);
  });

  it("bounds the time column even when another column has a lower bound", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    const other: Condition = {
      column: "timestamp",
      type: "datetime",
      operator: ">=",
      value: daysAgo(365),
    };
    expect(
      clampFilterToDataAccess([other], "cloud:hobby", "startTime", now),
    ).toEqual([
      other,
      {
        column: "startTime",
        type: "datetime",
        operator: ">=",
        value: daysAgo(hobbyDays),
      },
    ]);
  });

  it("adds the plan's lower time bound to a filter that has none", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    expect(
      clampFilterToDataAccess([yearFilter[2]], "cloud:hobby", "startTime", now),
    ).toEqual([
      yearFilter[2],
      {
        column: "startTime",
        type: "datetime",
        operator: ">=",
        value: daysAgo(hobbyDays),
      },
    ]);
  });
});
