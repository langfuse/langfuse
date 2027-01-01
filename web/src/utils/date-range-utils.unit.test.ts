// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  DASHBOARD_AGGREGATION_OPTIONS,
  DEFAULT_DASHBOARD_AGGREGATION_SELECTION,
  TABLE_AGGREGATION_OPTIONS,
  TIME_RANGES,
  dashboardDefaultDateRangeSchema,
  getOptimalInterval,
  rangeToString,
  resolveTimeRange,
} from "@/src/utils/date-range-utils";

describe("tracing time-range presets", () => {
  it("includes every Home preset, in the same order, through Past 1 year", () => {
    const homePresets = [...DASHBOARD_AGGREGATION_OPTIONS];
    const tracingPresets = TABLE_AGGREGATION_OPTIONS.filter((option) =>
      homePresets.includes(
        option as (typeof DASHBOARD_AGGREGATION_OPTIONS)[number],
      ),
    );

    expect(tracingPresets).toEqual(homePresets);
    expect(TABLE_AGGREGATION_OPTIONS.at(-1)).toBe("last1Year");
    expect(TIME_RANGES.last1Year).toMatchObject({
      label: "Past 1 year",
      abbreviation: "1y",
    });
    expect(
      resolveTimeRange(
        { urlValue: "1y", storedValue: null },
        TABLE_AGGREGATION_OPTIONS,
        "last1Day",
      ),
    ).toEqual({ range: "last1Year" });
  });
});

describe("dashboardDefaultDateRangeSchema", () => {
  it.each([
    ["90d", true],
    ["1700000000000-1700000000001", true],
    ["1700000000000-1700000000000", false],
    ["5abc-9", false],
  ])("validates %s as %s", (token, valid) => {
    expect(dashboardDefaultDateRangeSchema.safeParse(token).success).toBe(
      valid,
    );
  });
});

describe("resolveTimeRange (presence-XOR)", () => {
  const allowed = DASHBOARD_AGGREGATION_OPTIONS;
  const fallback = DEFAULT_DASHBOARD_AGGREGATION_SELECTION;

  it("uses the URL value when present, ignoring the stored preference", () => {
    expect(
      resolveTimeRange(
        { urlValue: "7d", storedValue: "30d" },
        allowed,
        fallback,
      ),
    ).toEqual({ range: "last7Days" });
  });

  it("falls back to the stored preference when the URL has no time param", () => {
    expect(
      resolveTimeRange(
        { urlValue: undefined, storedValue: "30d" },
        allowed,
        fallback,
      ),
    ).toEqual({ range: "last30Days" });
  });

  it("degrades to the fallback when the URL preset is invalid for this view (does not fall through to storage)", () => {
    // "6h" (last6Hours) is a table-only option, absent from the dashboard set.
    // Because the URL is present it wins under XOR, so the stored "30d" must be
    // ignored entirely and the result must be the fallback — never "30d".
    expect(
      resolveTimeRange(
        { urlValue: "6h", storedValue: "30d" },
        allowed,
        fallback,
      ),
    ).toEqual({ range: fallback });
  });

  it("prefers a saved view default over the stored preference, but not over the URL", () => {
    const sources = { viewDefault: "7d", storedValue: "30d" };
    expect(resolveTimeRange(sources, allowed, fallback)).toEqual({
      range: "last7Days",
    });
    expect(
      resolveTimeRange({ ...sources, urlValue: "90d" }, allowed, fallback),
    ).toEqual({ range: "last90Days" });
  });

  it("treats an empty-string URL value as absent", () => {
    expect(
      resolveTimeRange({ urlValue: "", storedValue: "7d" }, allowed, fallback),
    ).toEqual({ range: "last7Days" });
  });

  it("uses the view fallback when neither source is set", () => {
    expect(
      resolveTimeRange(
        { urlValue: undefined, storedValue: null },
        allowed,
        fallback,
      ),
    ).toEqual({ range: fallback });
  });

  it("degrades to the fallback when the stored preset is invalid for this view", () => {
    // "6h" (last6Hours) is a table-only option, absent from the dashboard set.
    expect(
      resolveTimeRange(
        { urlValue: undefined, storedValue: "6h" },
        allowed,
        fallback,
      ),
    ).toEqual({ range: fallback });
  });

  it("round-trips an absolute custom range from either source", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-01-08T00:00:00.000Z");
    const encoded = rangeToString({ from, to });

    expect(
      resolveTimeRange(
        { urlValue: encoded, storedValue: null },
        allowed,
        fallback,
      ),
    ).toEqual({ from, to });
    expect(
      resolveTimeRange(
        { urlValue: undefined, storedValue: encoded },
        allowed,
        fallback,
      ),
    ).toEqual({ from, to });
  });
});

describe("getOptimalInterval", () => {
  it.each([
    [9, { count: 1, unit: "hour" }],
    [54, { count: 6, unit: "hour" }],
    [216, { count: 1, unit: "day" }],
  ])("prefers an in-range interval for %i hours", (hours, expected) => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date(from.getTime() + hours * 60 * 60 * 1000);

    expect(getOptimalInterval(from, to)).toEqual(expected);
  });

  it("keeps the score-based fallback when no interval is in range", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-01-01T08:00:00.000Z");

    expect(getOptimalInterval(from, to)).toEqual({ count: 30, unit: "minute" });
  });
});
