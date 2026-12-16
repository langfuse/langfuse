import { describe, expect, it } from "vitest";
import { formatBillingPeriod } from "@/src/ee/features/billing/utils/formatBillingDate";

describe("formatBillingPeriod", () => {
  it("formats cycle bounds on the UTC calendar day", () => {
    // Cached cycle bounds are UTC midnight. West of UTC that instant is the
    // previous local evening, so a local calendar format is a day early.
    expect(
      formatBillingPeriod(
        new Date("2026-03-01T00:00:00.000Z"),
        new Date("2026-04-01T00:00:00.000Z"),
      ),
    ).toBe("March 1 to April 1, 2026");

    expect(
      formatBillingPeriod(
        new Date("2026-12-31T00:00:00.000Z"),
        new Date("2027-01-15T00:00:00.000Z"),
      ),
    ).toBe("December 31, 2026 to January 15, 2027");
  });
});
