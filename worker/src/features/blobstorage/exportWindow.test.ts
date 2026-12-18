import { describe, expect, it } from "vitest";
import {
  BLOB_STORAGE_LAG_BUFFER_MS,
  getFrequencyIntervalMs,
  getNextBlobExportSyncAt,
} from "./exportWindow";

const MINUTE_MS = 60 * 1000;
const schedulerRun = new Date("2026-12-16T10:00:00.000Z");

describe("getNextBlobExportSyncAt", () => {
  it.each(["every_20_minutes", "hourly", "daily", "weekly"])(
    "schedules a %s export one interval after the scheduler run it started in",
    (frequency) => {
      const intervalMs = getFrequencyIntervalMs(frequency);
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
      getNextBlobExportSyncAt(
        new Date("2026-12-16T09:47:13.000Z"),
        getFrequencyIntervalMs("hourly"),
      ),
    ).toEqual(new Date("2026-12-16T11:00:00.000Z"));
  });
});
