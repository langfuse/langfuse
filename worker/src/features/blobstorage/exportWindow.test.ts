import { describe, expect, it } from "vitest";
import {
  BLOB_STORAGE_LAG_BUFFER_MS,
  BLOB_STORAGE_REMAINDER_COALESCE_MS,
  getBlobExportWindow,
  getNextBlobExportSyncAt,
  isBlobExportWindowCaughtUp,
} from "./exportWindow";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const schedulerRun = new Date("2026-12-16T10:00:00.000Z");

const FREQUENCY_INTERVALS: [string, number][] = [
  ["every_20_minutes", 20 * MINUTE_MS],
  ["hourly", HOUR_MS],
  ["daily", DAY_MS],
  ["weekly", 7 * DAY_MS],
];

describe("getBlobExportWindow", () => {
  it.each(FREQUENCY_INTERVALS)(
    "caps a %s backlog window at one interval after its start",
    (frequency, intervalMs) => {
      const minTimestamp = new Date("2026-11-01T00:00:00.000Z");
      const window = getBlobExportWindow({
        minTimestamp,
        exportFrequency: frequency,
        now: new Date("2026-12-16T10:00:00.000Z"),
      });
      expect(window.frequencyIntervalMs).toBe(intervalMs);
      expect(window.maxTimestamp).toEqual(
        new Date(minTimestamp.getTime() + intervalMs),
      );
    },
  );

  it("ends a window that reaches the lag buffer at now minus the buffer", () => {
    const window = getBlobExportWindow({
      minTimestamp: new Date(schedulerRun.getTime() - 30 * MINUTE_MS),
      exportFrequency: "hourly",
      now: schedulerRun,
    });
    const lagBufferEnd = new Date(
      schedulerRun.getTime() - BLOB_STORAGE_LAG_BUFFER_MS,
    );
    expect(window.maxTimestamp).toEqual(lagBufferEnd);
    expect(window.uncappedMaxTimestamp).toEqual(lagBufferEnd);
    expect(isBlobExportWindowCaughtUp(window)).toBe(true);
  });

  it.each([
    [BLOB_STORAGE_REMAINDER_COALESCE_MS - 1, true],
    [BLOB_STORAGE_REMAINDER_COALESCE_MS, false],
  ])(
    "treats a capped window %sms short of the lag buffer as caught up: %s",
    (remainderMs, caughtUp) => {
      const window = getBlobExportWindow({
        minTimestamp: new Date(
          schedulerRun.getTime() -
            BLOB_STORAGE_LAG_BUFFER_MS -
            HOUR_MS -
            remainderMs,
        ),
        exportFrequency: "hourly",
        now: schedulerRun,
      });
      expect(
        window.uncappedMaxTimestamp.getTime() - window.maxTimestamp.getTime(),
      ).toBe(remainderMs);
      expect(isBlobExportWindowCaughtUp(window)).toBe(caughtUp);
    },
  );

  it("rejects an unknown frequency", () => {
    expect(() =>
      getBlobExportWindow({
        minTimestamp: new Date("2026-11-01T00:00:00.000Z"),
        exportFrequency: "monthly",
        now: schedulerRun,
      }),
    ).toThrow("Unsupported export frequency: monthly");
  });
});

describe("getNextBlobExportSyncAt", () => {
  it.each(FREQUENCY_INTERVALS)(
    "schedules a %s export one interval after the scheduler run it started in",
    (_frequency, intervalMs) => {
      // A caught-up run ends its window at its start minus the lag buffer. It
      // starts less than 19 minutes after its scheduler run, or reads a time just
      // before it when its host's clock is slightly behind.
      for (const startDelayMs of [
        -500,
        0,
        700,
        5 * MINUTE_MS,
        18 * MINUTE_MS,
      ]) {
        const windowEnd = new Date(
          schedulerRun.getTime() + startDelayMs - BLOB_STORAGE_LAG_BUFFER_MS,
        );
        expect(getNextBlobExportSyncAt(windowEnd, intervalMs)).toEqual(
          new Date(schedulerRun.getTime() + intervalMs),
        );
      }
    },
  );

  it("moves a window that started between scheduler runs onto the grid", () => {
    // A manual run at 10:07:13 ends its window at 09:47:13.
    expect(
      getNextBlobExportSyncAt(new Date("2026-12-16T09:47:13.000Z"), HOUR_MS),
    ).toEqual(new Date("2026-12-16T11:00:00.000Z"));
  });
});
