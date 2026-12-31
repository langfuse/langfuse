// @vitest-environment node

import { describe, expect, it } from "vitest";
import { formatRelativeTimestamp } from "./formatRelativeTimestamp.pure";

describe("formatRelativeTimestamp", () => {
  const NOW = new Date("2026-10-01T12:00:00Z").getTime();
  const ago = (seconds: number) => new Date(NOW - seconds * 1000);
  const DAY = 24 * 60 * 60;

  it('shows "just now" for sub-minute timestamps', () => {
    expect(formatRelativeTimestamp(ago(0), NOW)).toBe("just now");
    expect(formatRelativeTimestamp(ago(30), NOW)).toBe("just now");
    expect(formatRelativeTimestamp(ago(59), NOW)).toBe("just now");
  });

  it("clamps future timestamps to just now", () => {
    expect(formatRelativeTimestamp(ago(-120), NOW)).toBe("just now");
  });

  it("uses singular form for exactly 1 unit", () => {
    expect(formatRelativeTimestamp(ago(60), NOW)).toBe("1 minute ago");
    expect(formatRelativeTimestamp(ago(60 * 60), NOW)).toBe("1 hour ago");
    expect(formatRelativeTimestamp(ago(DAY), NOW)).toBe("1 day ago");
  });

  it("uses plural form for multiple units", () => {
    expect(formatRelativeTimestamp(ago(5 * 60), NOW)).toBe("5 minutes ago");
    expect(formatRelativeTimestamp(ago(3 * 60 * 60), NOW)).toBe("3 hours ago");
    expect(formatRelativeTimestamp(ago(6 * DAY), NOW)).toBe("6 days ago");
  });

  it("falls back to a locale date string after 7 days", () => {
    const result = formatRelativeTimestamp(ago(8 * DAY), NOW);
    expect(result).toMatch(/^\d{1,2}\/\d{1,2}\/\d{2}$/);
  });
});
