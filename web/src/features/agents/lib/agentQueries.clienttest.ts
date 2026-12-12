import { describe, expect, it } from "vitest";
import { activityValues } from "./agentQueries";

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
