import { entitlementAccess } from "@langfuse/shared";
import { clampQueryToDataAccess } from "@/src/features/dashboard/server/clampQueryToDataAccess";

const now = new Date("2026-12-09T12:00:00.000Z");
const daysAgo = (days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
const hobbyDays =
  entitlementAccess["cloud:hobby"].entitlementLimits["data-access-days"];

describe("clampQueryToDataAccess", () => {
  it("moves a Hobby query's start up to the plan's history", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    const query = {
      fromTimestamp: daysAgo(365),
      toTimestamp: now.toISOString(),
    };
    expect(clampQueryToDataAccess(query, "cloud:hobby", now)).toEqual({
      fromTimestamp: daysAgo(hobbyDays),
      toTimestamp: now.toISOString(),
    });
  });

  it("leaves a query within the history, or on an unlimited plan, as it is", () => {
    const query = {
      fromTimestamp: daysAgo(365),
      toTimestamp: now.toISOString(),
    };
    expect(clampQueryToDataAccess(query, "cloud:pro", now)).toBe(query);
    const recent = {
      fromTimestamp: daysAgo(7),
      toTimestamp: now.toISOString(),
    };
    expect(clampQueryToDataAccess(recent, "cloud:hobby", now)).toBe(recent);
  });

  it("shows the history up to now for a range that ends before it", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    const query = { fromTimestamp: daysAgo(200), toTimestamp: daysAgo(100) };
    expect(clampQueryToDataAccess(query, "cloud:hobby", now)).toEqual({
      fromTimestamp: daysAgo(hobbyDays),
      toTimestamp: now.toISOString(),
    });
  });
});
