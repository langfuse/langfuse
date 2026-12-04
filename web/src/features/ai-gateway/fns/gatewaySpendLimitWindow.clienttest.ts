import { describe, expect, it } from "vitest";
import {
  getGatewaySpendLimitWindowEnd,
  getGatewaySpendLimitWindowStart,
} from "./gatewaySpendLimitWindow";

/**
 * Pins UTC calendar window boundaries in parity with
 * `ai-gateway/src/spend/window.rs` (`windows_follow_utc_calendar_boundaries`).
 */
describe("gatewaySpendLimitWindow", () => {
  it("follows UTC calendar boundaries across daily, weekly, monthly, and total intervals", () => {
    // Sunday late in December so the week starts in the previous week and month ends in the next year.
    const now = new Date("2026-12-27T23:59:59Z");

    const cases = [
      {
        interval: "DAILY" as const,
        start: "2026-12-27T00:00:00.000Z",
        end: "2026-12-28T00:00:00.000Z",
      },
      {
        interval: "WEEKLY" as const,
        start: "2026-12-21T00:00:00.000Z",
        end: "2026-12-28T00:00:00.000Z",
      },
      {
        interval: "MONTHLY" as const,
        start: "2026-12-01T00:00:00.000Z",
        end: "2027-01-01T00:00:00.000Z",
      },
      {
        interval: "TOTAL" as const,
        start: "1970-01-01T00:00:00.000Z",
        end: null,
      },
    ];

    for (const { interval, start, end } of cases) {
      const windowStart = getGatewaySpendLimitWindowStart(interval, now);
      expect(windowStart.toISOString(), interval).toBe(start);

      const windowEnd = getGatewaySpendLimitWindowEnd(interval, windowStart);
      expect(windowEnd ? windowEnd.toISOString() : null, interval).toBe(end);
    }
  });

  it("treats Monday 00:00:00Z as the start of its own weekly window", () => {
    const monday = new Date("2026-12-28T00:00:00Z");
    expect(
      getGatewaySpendLimitWindowStart("WEEKLY", monday).toISOString(),
    ).toBe("2026-12-28T00:00:00.000Z");
  });

  it("handles leap-year February monthly rollover", () => {
    const leapDay = new Date("2028-02-29T12:00:00Z");
    const start = getGatewaySpendLimitWindowStart("MONTHLY", leapDay);
    expect(start.toISOString()).toBe("2028-02-01T00:00:00.000Z");
    expect(getGatewaySpendLimitWindowEnd("MONTHLY", start)?.toISOString()).toBe(
      "2028-03-01T00:00:00.000Z",
    );
  });
});
