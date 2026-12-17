// @vitest-environment node

// @vitest-environment jsdom

import { afterEach, describe, it, expect, vi } from "vitest";
import {
  formatCompactRelativeTime,
  formatIntervalSeconds,
  getTimezoneDetails,
} from "@/src/utils/dates";

describe("formatCompactRelativeTime", () => {
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
  const DAY = 24 * 60 * 60;

  it.each([
    [30, "just now"],
    [5 * 60, "5m ago"],
    [3 * 60 * 60, "3h ago"],
    [15 * DAY, "15d ago"],
    [45 * DAY, "1mo ago"],
    // days 360-364 must stay in months, not round down to "0y ago"
    [362 * DAY, "12mo ago"],
    [400 * DAY, "1y ago"],
    [800 * DAY, "2y ago"],
  ])("formats %ds ago as %s", (seconds, expected) => {
    expect(formatCompactRelativeTime(ago(seconds))).toBe(expected);
  });

  it("clamps future timestamps to just now", () => {
    expect(formatCompactRelativeTime(ago(-120))).toBe("just now");
  });
});

describe("formatIntervalSeconds", () => {
  it("keeps sub-minute durations in decimal-seconds form", () => {
    expect(formatIntervalSeconds(5)).toBe("5.00s");
    expect(formatIntervalSeconds(59.4, 1)).toBe("59.4s");
  });

  it("zero-pads single-digit minute/second components", () => {
    // pad() previously sliced from the front ("005".slice(2) === "5"), so
    // single-digit components rendered unpadded ("20m 0s", "1h 5m 3s").
    expect(formatIntervalSeconds(1200)).toBe("20m 00s");
    expect(formatIntervalSeconds(3903)).toBe("1h 05m 03s");
    expect(formatIntervalSeconds(9945)).toBe("2h 45m 45s");
  });
});

describe("getTimezoneDetails", () => {
  const mockTimezone = (timeZone: string, timezoneOffsetMinutes: number) => {
    const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(
      Intl.DateTimeFormat.prototype,
      "resolvedOptions",
    ).mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone };
    });
    vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(
      timezoneOffsetMinutes,
    );
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["UTC", 0, "UTC (UTC+0)"],
    ["Europe/Berlin", -60, "Europe/Berlin (UTC+1)"],
    ["America/New_York", 300, "America/New York (UTC-5)"],
  ])("formats whole-hour offsets for %s", (timeZone, offset, expected) => {
    mockTimezone(timeZone, offset);
    expect(getTimezoneDetails()).toBe(expected);
  });

  it.each([
    ["Asia/Kolkata", -330, "Asia/Kolkata (UTC+5:30)"],
    ["Asia/Kathmandu", -345, "Asia/Kathmandu (UTC+5:45)"],
    ["America/St_Johns", 210, "America/St Johns (UTC-3:30)"],
  ])("formats non-whole-hour offsets for %s", (timeZone, offset, expected) => {
    // Previously rendered as decimal hours: "UTC+5.5", "UTC+5.75", "UTC-3.5".
    mockTimezone(timeZone, offset);
    expect(getTimezoneDetails()).toBe(expected);
  });
});
