import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolvePeriodRange } from "./periodRange";

describe("resolvePeriodRange", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives a return visit the same bounds until they fall behind now", () => {
    const first = resolvePeriodRange("project:7d", { range: "last7Days" });
    vi.advanceTimersByTime(3 * 60_000);
    const returned = resolvePeriodRange("project:7d", { range: "last7Days" });
    expect(returned).toEqual(first);
    expect(returned?.to.getTime()).toBeGreaterThanOrEqual(Date.now());

    vi.advanceTimersByTime(3 * 60_000);
    const later = resolvePeriodRange("project:7d", { range: "last7Days" });
    expect(later?.to.getTime()).toBeGreaterThanOrEqual(Date.now());
    expect(later).not.toEqual(first);
  });
});
