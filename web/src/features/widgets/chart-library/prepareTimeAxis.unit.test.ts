import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  prepareTimeAxis,
  parseChartTimestamp,
} from "@/src/features/widgets/chart-library/prepareTimeAxis";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const MONTH_DAY = /[A-Z][a-z]{2}\s\d/; // e.g. "Jun 28"

describe("prepareTimeAxis", () => {
  it("intraday span → time-only ticks (no dates)", () => {
    const start = Date.UTC(2026, 5, 28, 0);
    const values = Array.from({ length: 24 }, (_, h) => iso(start + h * HOUR));
    const axis = prepareTimeAxis(values, 6);

    expect(axis.mode).toBe("time");
    const label = axis.formatTick(values[5]);
    expect(/\d/.test(label)).toBe(true);
    expect(MONTH_DAY.test(label)).toBe(false); // never a date on a time-scale tick
  });

  it("temporal axes opt into vertical grid lines; categorical axes stay clean", () => {
    const start = Date.UTC(2026, 5, 28, 0);
    const temporal = Array.from({ length: 24 }, (_, h) =>
      iso(start + h * HOUR),
    );
    expect(prepareTimeAxis(temporal, 6).showVerticalGrid).toBe(true);

    const categorical = ["run-alpha", "run-beta", "run-gamma"];
    expect(prepareTimeAxis(categorical, 6).showVerticalGrid).toBe(false);
  });

  it("span >24h uses date mode (no hour-only ticks repeating across midnight)", () => {
    // 36 hourly buckets ≈ 35h span — must NOT be time mode (would duplicate hours).
    const start = Date.UTC(2026, 5, 28, 0);
    const values = Array.from({ length: 36 }, (_, h) => iso(start + h * HOUR));
    const axis = prepareTimeAxis(values, 6);
    expect(axis.mode).toBe("date");
  });

  it("a single day (≤24h) stays time mode", () => {
    const start = Date.UTC(2026, 5, 28, 0);
    const values = Array.from({ length: 24 }, (_, h) => iso(start + h * HOUR));
    expect(prepareTimeAxis(values, 6).mode).toBe("time");
  });

  it("distinguishes two consecutive daily buckets on the axis and in the tooltip", () => {
    const days = ["2026-11-01T00:00:00.000Z", "2026-11-02T00:00:00.000Z"];
    const axis = prepareTimeAxis(days);

    expect(days.map(axis.formatTick)).toEqual(["Nov 1", "Nov 2"]);
    expect(days.map(axis.formatTooltip)).toEqual([
      "Nov 1, 2026",
      "Nov 2, 2026",
    ]);
  });

  it("date ticks add the year only when the range crosses a year boundary", () => {
    const sameYear = Array.from({ length: 14 }, (_, d) =>
      iso(Date.UTC(2026, 5, 1) + d * DAY),
    );
    expect(
      /\d{4}/.test(prepareTimeAxis(sameYear, 6).formatTick(sameYear[0])),
    ).toBe(false);

    // Dec 26 → Jan 8 across the 2025/2026 boundary.
    const crossYear = Array.from({ length: 14 }, (_, d) =>
      iso(Date.UTC(2025, 11, 26) + d * DAY),
    );
    const axis = prepareTimeAxis(crossYear, 6);
    expect(axis.mode).toBe("date");
    expect(/2025|2026/.test(axis.formatTick(crossYear[0]))).toBe(true);
  });

  it("multi-day span → date ticks aligned to whole days (uniform gaps)", () => {
    // hourly buckets across 5 days → 120 points
    const start = Date.UTC(2026, 5, 1, 0);
    const values = Array.from({ length: 24 * 5 }, (_, i) =>
      iso(start + i * HOUR),
    );
    const axis = prepareTimeAxis(values, 6);

    expect(axis.mode).toBe("date");
    // bucketsPerDay = 24 → shown ticks land a whole number of days apart.
    // In date mode `interval` is always numeric (the string interval is only for
    // the categorical branch), but its type is `number | "equidistantPreserveStart"`,
    // so coerce for the arithmetic. (LFE-10602)
    expect((Number(axis.interval) + 1) % 24).toBe(0);
    expect(MONTH_DAY.test(axis.formatTick(values[0]))).toBe(true);
  });

  it("daily buckets over a couple of weeks → date mode, evenly thinned", () => {
    const start = Date.UTC(2026, 5, 1, 0);
    const values = Array.from({ length: 14 }, (_, d) => iso(start + d * DAY));
    const axis = prepareTimeAxis(values, 5);

    expect(axis.mode).toBe("date");
    expect(axis.interval).toBeGreaterThanOrEqual(1); // 14 days, ≤5 ticks → skip some
  });

  it("very long span → month labels", () => {
    const start = Date.UTC(2026, 0, 1, 0);
    const values = Array.from({ length: 200 }, (_, d) => iso(start + d * DAY));
    const axis = prepareTimeAxis(values, 6);

    expect(axis.mode).toBe("month");
    expect(/[A-Z][a-z]{2}\s\d{4}/.test(axis.formatTick(values[0]))).toBe(true);
  });

  it("tooltip always carries the year", () => {
    const values = [
      iso(Date.UTC(2026, 5, 28, 23)),
      iso(Date.UTC(2026, 5, 29, 0)),
    ];
    const axis = prepareTimeAxis(values, 6);
    expect(/2026/.test(axis.formatTooltip(values[0]))).toBe(true);
  });

  it("tooltip keeps the time for sub-day buckets in date mode (distinguishes hours)", () => {
    // hourly buckets across 7 days → date mode, but each bucket is an hour
    const start = Date.UTC(2026, 5, 1, 0);
    const values = Array.from({ length: 24 * 7 }, (_, i) =>
      iso(start + i * HOUR),
    );
    const axis = prepareTimeAxis(values, 6);
    expect(axis.mode).toBe("date");
    const oneAm = axis.formatTooltip(iso(Date.UTC(2026, 5, 2, 1)));
    const elevenPm = axis.formatTooltip(iso(Date.UTC(2026, 5, 2, 23)));
    expect(oneAm).not.toBe(elevenPm); // 1 AM vs 11 PM must differ
    expect(/\b(AM|PM)\b/.test(oneAm)).toBe(true);
  });

  it("daily buckets get a time-free tooltip (no spurious 12:00 AM)", () => {
    const start = Date.UTC(2026, 5, 1, 0);
    const values = Array.from({ length: 14 }, (_, d) => iso(start + d * DAY));
    const axis = prepareTimeAxis(values, 6);
    expect(/\b(AM|PM)\b/.test(axis.formatTooltip(values[0]))).toBe(false);
  });

  it("non-temporal labels (compare-view run names) pass through verbatim", () => {
    // Bare integers and arbitrary strings are run names, not timestamps.
    const values = ["1", "47", "20241230", "baseline-run"];
    const axis = prepareTimeAxis(values, 6);
    expect(axis.mode).toBe("category");
    expect(axis.formatTick("20241230")).toBe("20241230");
    expect(axis.formatTick("baseline-run")).toBe("baseline-run");
    expect(axis.formatTooltip("1")).toBe("1");
  });

  it("categorical axis thins width-aware (equidistant), not by a numeric index step (LFE-10583)", () => {
    // The smear bug: a numeric recharts `interval` shows every Nth tick BY INDEX
    // and skips the label-collision test, so long entity names overlap however
    // few we target. The fix hands recharts "equidistantPreserveStart" so it
    // picks the even step whose *rendered* labels don't collide — even spacing,
    // width-aware, robust to hundreds of points.
    const manyLongRuns = Array.from(
      { length: 200 },
      (_, i) => `demo-dataset-run-${i}-demo-english-transcription-dataset`,
    );
    const axis = prepareTimeAxis(manyLongRuns, 6);
    expect(axis.mode).toBe("category");
    // The crux: NOT a numeric index step (which smears) — the width-aware one.
    expect(axis.interval).toBe("equidistantPreserveStart");
    // A deliberate gap between the (thinned) ticks, so they read as a handful.
    expect(axis.tickProps.minTickGap).toBeGreaterThan(0);
  });

  it("long categorical labels are angled and end-truncated, full name in tooltip (LFE-10583)", () => {
    // The experiments / dataset-compare x-axis: long entity (run) names that
    // recharts would otherwise render flat and overlap into a smear.
    const runs = [
      "demo-dataset-run-0-demo-english-transcription-dataset",
      "demo-dataset-run-1-demo-english-transcription-dataset",
      "demo-dataset-run-2-demo-english-transcription-dataset",
    ];
    const axis = prepareTimeAxis(runs, 6);
    expect(axis.mode).toBe("category");

    // Angled + end-anchored so neighbours don't collide horizontally.
    expect(axis.tickProps.angle).toBeLessThan(0);
    expect(axis.tickProps.textAnchor).toBe("end");

    // Shown tick is truncated (keeps the distinguishing head, drops the tail)…
    const shown = axis.formatTick(runs[1]);
    expect(shown.length).toBeLessThan(runs[1].length);
    expect(shown.endsWith("…")).toBe(true);
    expect(shown.startsWith("demo-dataset-run-1")).toBe(true);
    // …but the different runs still truncate to DIFFERENT strings.
    expect(axis.formatTick(runs[0])).not.toBe(axis.formatTick(runs[1]));

    // …while the tooltip carries the full, untruncated name (nothing lost).
    expect(axis.formatTooltip(runs[1])).toBe(runs[1]);
  });

  it("truncates categorical ticks by code point, including the ellipsis in the cap", () => {
    const prefix = `${"a".repeat(22)}🚀`;
    const exactFit = `${prefix}x`;
    const longer = `${prefix}xy`;
    const axis = prepareTimeAxis([exactFit, longer], 6);

    expect(axis.formatTick(exactFit)).toBe(exactFit);
    expect(axis.formatTick(longer)).toBe(`${prefix}…`);
  });

  it("short categorical labels are not truncated and time ticks stay flat + numeric", () => {
    const shortCategories = prepareTimeAxis(["run-a", "run-b", "run-c"], 6);
    expect(shortCategories.formatTick("run-a")).toBe("run-a");
    expect(shortCategories.tickProps.angle).toBeLessThan(0);

    // Time-mode ticks stay flat with a numeric index step (no width-aware
    // equidistant thinning). They also pad the right edge so the last date
    // has a small gutter past the end-anchored label.
    const start = Date.UTC(2026, 5, 28, 0);
    const timeVals = Array.from({ length: 24 }, (_, h) =>
      iso(start + h * HOUR),
    );
    const timeAxis = prepareTimeAxis(timeVals, 6);
    expect(timeAxis.tickProps.angle).toBeUndefined();
    expect(timeAxis.tickProps.padding?.right).toBeGreaterThanOrEqual(16);
    expect(typeof timeAxis.interval).toBe("number");
  });

  it("date-mode axes also pad the right edge so the last date is not clipped", () => {
    const values = Array.from({ length: 14 }, (_, d) =>
      iso(Date.UTC(2026, 7, 1) + d * DAY),
    );
    const axis = prepareTimeAxis(values, 6);
    expect(axis.mode).toBe("date");
    expect(axis.tickProps.padding?.right).toBeGreaterThanOrEqual(16);
    expect(axis.tickProps.angle).toBeUndefined();
  });

  it("hideCategoryTickLabels blanks the entity axis but keeps the full name in the tooltip", () => {
    // Opt-in for the experiments / dataset-compare charts: long entity names are
    // hidden from the axis and surfaced only on hover.
    const runs = [
      "demo-dataset-run-0-demo-english-transcription-dataset",
      "demo-dataset-run-1-demo-english-transcription-dataset",
    ];
    const axis = prepareTimeAxis(runs, 6, { hideCategoryTickLabels: true });
    expect(axis.mode).toBe("category");
    // Every tick drawn (interval 0), but the label is blank…
    expect(axis.interval).toBe(0);
    expect(axis.formatTick(runs[0])).toBe("");
    // …no angle needed, just a slim axis…
    expect(axis.tickProps.angle).toBeUndefined();
    expect(axis.tickProps.height).toBeGreaterThan(0);
    // …and the full name is still available for the tooltip.
    expect(axis.formatTooltip(runs[0])).toBe(runs[0]);
  });

  it("hideCategoryTickLabels leaves a temporal axis untouched (timestamp labels stay)", () => {
    const start = Date.UTC(2026, 5, 28, 0);
    const timeVals = Array.from({ length: 24 }, (_, h) =>
      iso(start + h * HOUR),
    );
    const axis = prepareTimeAxis(timeVals, 6, { hideCategoryTickLabels: true });
    expect(axis.mode).toBe("time");
    // The flag only affects the categorical branch — time ticks still render.
    expect(axis.formatTick(timeVals[0]).length).toBeGreaterThan(0);
  });

  it("does not coerce bare numeric strings into epoch dates", () => {
    expect(parseChartTimestamp("1")).toBeNull();
    expect(parseChartTimestamp("20241230")).toBeNull();
    expect(parseChartTimestamp("2026-06-28")?.getTime()).toBe(
      Date.UTC(2026, 5, 28),
    );
  });

  it("parses a no-timezone ClickHouse datetime as UTC (not local)", () => {
    expect(parseChartTimestamp("2026-06-28 23:00:00")?.getTime()).toBe(
      Date.UTC(2026, 5, 28, 23, 0, 0),
    );
    expect(parseChartTimestamp("2026-06-28T23:00:00.000Z")?.getTime()).toBe(
      Date.UTC(2026, 5, 28, 23, 0, 0),
    );
    expect(parseChartTimestamp("not a date")).toBeNull();
  });

  describe("UTC calendar labels when the browser is west of UTC", () => {
    const previousTz = process.env.TZ;

    beforeEach(() => {
      process.env.TZ = "America/Los_Angeles";
    });

    afterEach(() => {
      if (previousTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTz;
      }
    });

    it("date ticks and tooltips use the UTC calendar day, not the local previous evening", () => {
      // UTC midnight Jun 28 is still Jun 27 evening in PT. Formatting in local
      // time made the axis read one day early.
      const values = Array.from({ length: 14 }, (_, d) =>
        iso(Date.UTC(2026, 5, 28) + d * DAY),
      );
      const axis = prepareTimeAxis(values, 6);
      expect(axis.mode).toBe("date");
      expect(axis.formatTick(values[0])).toBe("Jun 28");
      expect(axis.formatTooltip(values[0])).toBe("Jun 28, 2026");
      expect(axis.formatTick("2026-06-28")).toBe("Jun 28");
    });

    it("month ticks use the UTC month (UTC midnight Jun 1 is still May locally)", () => {
      const values = Array.from({ length: 200 }, (_, d) =>
        iso(Date.UTC(2026, 5, 1) + d * DAY),
      );
      const axis = prepareTimeAxis(values, 6);
      expect(axis.mode).toBe("month");
      expect(axis.formatTick(values[0])).toBe("Jun 2026");
    });

    it("hourly buckets under a date label use the local day", () => {
      const start = Date.UTC(2026, 5, 28, 3); // Jun 27, 8 PM PT
      const values = Array.from({ length: 24 * 3 }, (_, h) =>
        iso(start + h * HOUR),
      );
      const axis = prepareTimeAxis(values, 6);
      expect(axis.mode).toBe("date");
      expect(axis.formatTick(values[0])).toBe("Jun 27");
      // Intl joins the date and time with ", " or " at " depending on the runtime.
      expect(axis.formatTooltip(values[0])).toMatch(
        /^Jun 27, 2026(?:,| at) 8:00\sPM$/,
      );
    });

    it("utcLabels keeps hourly buckets on the UTC day and hour", () => {
      const start = Date.UTC(2026, 5, 28, 3); // Jun 27, 8 PM PT
      const values = Array.from({ length: 24 * 3 }, (_, h) =>
        iso(start + h * HOUR),
      );
      const axis = prepareTimeAxis(values, 6, { utcLabels: true });
      expect(axis.formatTick(values[0])).toBe("Jun 28");
      expect(axis.formatTooltip(values[0])).toMatch(
        /^Jun 28, 2026(?:,| at) 3:00\sAM$/,
      );
    });

    it("intraday time ticks stay in local time", () => {
      const start = Date.UTC(2026, 5, 28, 18); // 11 AM PT
      const values = Array.from({ length: 12 }, (_, h) =>
        iso(start + h * HOUR),
      );
      const axis = prepareTimeAxis(values, 6);
      expect(axis.mode).toBe("time");
      expect(axis.formatTick(values[0])).toMatch(/11\s?AM/i);
    });
  });
});
