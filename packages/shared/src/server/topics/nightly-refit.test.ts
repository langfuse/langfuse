import { describe, expect, it } from "vitest";
import { env } from "../../env";
import { nightlyRefitSlot } from "./nightly-refit";

const hourUtc = 4;
const now = new Date("2026-11-04T06:00:00.000Z");

describe("nightlyRefitSlot", () => {
  it("spreads projects within the window after the configured hour", () => {
    const slots = Array.from({ length: 50 }, (_, index) =>
      nightlyRefitSlot(`project-${index}`, now, hourUtc),
    );
    for (const slot of slots) {
      expect(slot.getTime()).toBeGreaterThanOrEqual(
        Date.parse("2026-11-04T04:00:00.000Z"),
      );
      expect(slot.getTime()).toBeLessThan(
        Date.parse("2026-11-04T04:30:00.000Z"),
      );
    }
    expect(new Set(slots.map(Number)).size).toBeGreaterThan(10);
    expect(nightlyRefitSlot("project-0", now, hourUtc)).toEqual(slots[0]);
  });

  it("returns the previous day's slot before today's has passed", () => {
    const slot = nightlyRefitSlot(
      "project",
      new Date("2026-11-04T03:00:00.000Z"),
      hourUtc,
    );
    expect(slot.toISOString().startsWith("2026-11-03T04:")).toBe(true);
  });

  it("uses the cloud region's worker hour unless an hour is configured", () => {
    const original = {
      LANGFUSE_TOPICS_NIGHTLY_REFIT_HOUR_UTC:
        env.LANGFUSE_TOPICS_NIGHTLY_REFIT_HOUR_UTC,
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    };
    try {
      Object.assign(env, {
        LANGFUSE_TOPICS_NIGHTLY_REFIT_HOUR_UTC: undefined,
        NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "JP",
      });
      expect(nightlyRefitSlot("project", now).getUTCHours()).toBe(19);
      env.LANGFUSE_TOPICS_NIGHTLY_REFIT_HOUR_UTC = 6;
      expect(nightlyRefitSlot("project", now).getUTCHours()).toBe(6);
    } finally {
      Object.assign(env, original);
    }
  });
});
