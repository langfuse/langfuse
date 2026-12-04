import { describe, expect, it } from "vitest";

import { getDlqRetryDelayMs } from "../services/dlq/dlqRetryService";

describe("getDlqRetryDelayMs", () => {
  it("computes the retry delay from serialized payload timestamps", () => {
    const nowMs = Date.parse("2026-01-01T00:10:00.000Z");

    expect(getDlqRetryDelayMs("2026-01-01T00:00:00.000Z", nowMs)).toBe(600_000);
    expect(
      getDlqRetryDelayMs(Date.parse("2026-01-01T00:09:00.000Z"), nowMs),
    ).toBe(60_000);
    expect(getDlqRetryDelayMs("not-a-date", nowMs)).toBeUndefined();
    expect(getDlqRetryDelayMs(undefined, nowMs)).toBeUndefined();
  });
});
