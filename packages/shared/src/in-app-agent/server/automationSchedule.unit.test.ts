import { describe, expect, it } from "vitest";

import {
  automationOccurrences,
  compileAutomationTriggers,
} from "./automationSchedule";

// March 1, 2026 is a Sunday.
function marchDays(cron: string, throughDay: number) {
  const schedule = compileAutomationTriggers([cron], "UTC");
  return [
    ...automationOccurrences(
      schedule,
      new Date("2026-03-01T00:00:00Z"),
      new Date(Date.UTC(2026, 2, throughDay + 1)),
    ),
  ].map((occurrence) => Number(occurrence.intendedLocalTime.slice(8, 10)));
}

describe("automation cron day fields", () => {
  it("runs on either day field when the day of month has a step", () => {
    expect(marchDays("0 9 */2 * 1", 14)).toEqual([1, 2, 3, 5, 7, 9, 11, 13]);
  });

  it("runs on either day field when the weekday has a step", () => {
    expect(marchDays("0 9 15 * */2", 14)).toEqual([1, 3, 5, 7, 8, 10, 12, 14]);
  });

  it("keeps the other field as the only restriction when one covers every day", () => {
    const mondays = [2, 9, 16, 23, 30];
    expect(marchDays("0 9 * * 1", 31)).toEqual(mondays);
    expect(marchDays("0 9 */1 * 1", 31)).toEqual(mondays);
    expect(marchDays("0 9 1-31 * 1", 31)).toEqual(mondays);
    expect(marchDays("0 9 15 * *", 31)).toEqual([15]);
    expect(marchDays("0 9 15 * 0-7", 31)).toEqual([15]);
  });

  it("runs on either day field when both are plain restrictions", () => {
    expect(marchDays("0 9 1 * 1", 14)).toEqual([1, 2, 9]);
  });
});
