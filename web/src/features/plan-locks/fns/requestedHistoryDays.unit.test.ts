import { describe, expect, it } from "vitest";

import { requestedHistoryDays } from "@/src/features/plan-locks/fns/requestedHistoryDays";

const now = new Date("2026-12-09T12:00:00.000Z");
const ago = (milliseconds: number) => new Date(now.getTime() - milliseconds);
const DAY = 24 * 60 * 60 * 1000;

describe("requestedHistoryDays", () => {
  it("keeps a preset's length when it was picked minutes ago", () => {
    expect(requestedHistoryDays(ago(30 * DAY + 5 * 60 * 1000), now)).toBe(30);
  });

  it("counts a range that reaches further back as one more day", () => {
    expect(requestedHistoryDays(ago(31 * DAY), now)).toBe(31);
  });
});
