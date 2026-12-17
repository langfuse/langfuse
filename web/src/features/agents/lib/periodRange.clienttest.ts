import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_LEAD_MS, resolvePeriodRange } from "./periodRange";

describe("resolvePeriodRange", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives a return visit the same bounds until they fall behind now", () => {
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    const first = resolvePeriodRange("project:7d", { range: "last7Days" });
    vi.advanceTimersByTime(MAX_LEAD_MS / 2);
    const returned = resolvePeriodRange("project:7d", { range: "last7Days" });
    expect(returned).toEqual(first);
    expect(returned?.to.getTime()).toBeGreaterThanOrEqual(Date.now());

    vi.advanceTimersByTime(MAX_LEAD_MS);
    const later = resolvePeriodRange("project:7d", { range: "last7Days" });
    expect(later?.to.getTime()).toBeGreaterThanOrEqual(Date.now());
    expect(later).not.toEqual(first);
  });

  it("ends inside the chart interval that holds now", () => {
    vi.setSystemTime(new Date("2026-12-17T12:58:00Z"));
    const range = resolvePeriodRange("project:hourly", { range: "last7Days" });
    expect(range?.to.getTime()).toBeGreaterThanOrEqual(Date.now());
    expect(range?.to.getTime()).toBeLessThan(
      Date.parse("2026-12-17T13:00:00Z"),
    );
  });
});
