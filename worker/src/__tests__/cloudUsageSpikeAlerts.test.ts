import { describe, it, expect } from "vitest";
import {
  computeUsageSpikeWindow,
  detectOrgUsageSpikes,
  type DailyProjectUsageRow,
  type EligibleOrgForSpikeDetection,
} from "../ee/cloudUsageSpikeAlerts/detectUsageSpikes";
import { getUsageSpikeIdempotencyKey } from "../ee/cloudUsageSpikeAlerts/handleCloudUsageSpikeAlertJob";

const utcDay = (isoDate: string): Date => new Date(`${isoDate}T00:00:00.000Z`);

describe("cloudUsageSpikeAlerts", () => {
  describe("computeUsageSpikeWindow", () => {
    it("computes the last complete UTC day and trailing baseline window", () => {
      const now = new Date("2026-04-15T01:05:00.000Z");
      const window = computeUsageSpikeWindow(now, 7);

      expect(window.evaluatedDateUtc).toBe("2026-04-14");
      expect(window.lastDayStart.toISOString()).toBe(
        "2026-04-14T00:00:00.000Z",
      );
      expect(window.lastDayEnd.toISOString()).toBe("2026-04-15T00:00:00.000Z");
      expect(window.baselineStart.toISOString()).toBe(
        "2026-04-07T00:00:00.000Z",
      );
    });
  });

  describe("detectOrgUsageSpikes", () => {
    const lastDayStart = utcDay("2026-04-14");
    const baselineStart = utcDay("2026-04-07");

    const orgA: EligibleOrgForSpikeDetection = {
      id: "org-a",
      name: "Acme Corp",
      projects: [
        { id: "proj-1", name: "Production API" },
        { id: "proj-2", name: "Staging" },
        { id: "proj-3", name: "Internal Eval" },
      ],
    };

    it("detects a spike exceeding both multiplier and minUnits with sorted top projects", () => {
      // 7-day baseline total = 700,000 => 100,000/day avg
      // Last day = 400,000 (4.0x avg, >= 100,000 minUnits)
      const dailyCounts: DailyProjectUsageRow[] = [
        { bucket: utcDay("2026-04-07"), projectId: "proj-1", count: 100_000 },
        { bucket: utcDay("2026-04-08"), projectId: "proj-1", count: 100_000 },
        { bucket: utcDay("2026-04-09"), projectId: "proj-1", count: 100_000 },
        { bucket: utcDay("2026-04-10"), projectId: "proj-1", count: 100_000 },
        { bucket: utcDay("2026-04-11"), projectId: "proj-1", count: 100_000 },
        { bucket: utcDay("2026-04-12"), projectId: "proj-1", count: 100_000 },
        { bucket: utcDay("2026-04-13"), projectId: "proj-1", count: 100_000 },
        // Last day across 3 projects
        { bucket: utcDay("2026-04-14"), projectId: "proj-2", count: 100_000 },
        { bucket: utcDay("2026-04-14"), projectId: "proj-1", count: 280_000 },
        { bucket: utcDay("2026-04-14"), projectId: "proj-3", count: 20_000 },
      ];

      const spikes = detectOrgUsageSpikes({
        orgs: [orgA],
        dailyCounts,
        lastDayStart,
        baselineStart,
        baselineDays: 7,
        multiplier: 3,
        minUnits: 100_000,
        topProjectsLimit: 2,
      });

      expect(spikes).toHaveLength(1);
      expect(spikes[0]).toMatchObject({
        orgId: "org-a",
        orgName: "Acme Corp",
        evaluatedDateUtc: "2026-04-14",
        lastDayUnits: 400_000,
        baselineDailyAvg: 100_000,
        baselineDays: 7,
        spikeMultiple: 4,
      });
      expect(spikes[0].topProjects).toEqual([
        {
          projectId: "proj-1",
          projectName: "Production API",
          units: 280_000,
          sharePercent: 70,
        },
        {
          projectId: "proj-2",
          projectName: "Staging",
          units: 100_000,
          sharePercent: 25,
        },
      ]);
    });

    it("does not trigger when lastDayUnits is below minUnits even if multiplier is exceeded", () => {
      const dailyCounts: DailyProjectUsageRow[] = [
        { bucket: utcDay("2026-04-13"), projectId: "proj-1", count: 7_000 }, // 1,000/day avg
        { bucket: utcDay("2026-04-14"), projectId: "proj-1", count: 50_000 }, // 50x, but < 100k min
      ];

      const spikes = detectOrgUsageSpikes({
        orgs: [orgA],
        dailyCounts,
        lastDayStart,
        baselineStart,
        baselineDays: 7,
        multiplier: 3,
        minUnits: 100_000,
      });

      expect(spikes).toHaveLength(0);
    });

    it("does not trigger when multiplier is not exceeded even if minUnits is met", () => {
      const dailyCounts: DailyProjectUsageRow[] = [
        { bucket: utcDay("2026-04-13"), projectId: "proj-1", count: 700_000 }, // 100k/day avg
        { bucket: utcDay("2026-04-14"), projectId: "proj-1", count: 250_000 }, // 2.5x < 3x
      ];

      const spikes = detectOrgUsageSpikes({
        orgs: [orgA],
        dailyCounts,
        lastDayStart,
        baselineStart,
        baselineDays: 7,
        multiplier: 3,
        minUnits: 100_000,
      });

      expect(spikes).toHaveLength(0);
    });

    it("triggers with null spikeMultiple when baseline is zero and lastDayUnits >= minUnits", () => {
      const dailyCounts: DailyProjectUsageRow[] = [
        { bucket: utcDay("2026-04-14"), projectId: "proj-1", count: 150_000 },
      ];

      const spikes = detectOrgUsageSpikes({
        orgs: [orgA],
        dailyCounts,
        lastDayStart,
        baselineStart,
        baselineDays: 7,
        multiplier: 3,
        minUnits: 100_000,
      });

      expect(spikes).toHaveLength(1);
      expect(spikes[0].baselineDailyAvg).toBe(0);
      expect(spikes[0].spikeMultiple).toBeNull();
      expect(spikes[0].lastDayUnits).toBe(150_000);
    });
  });

  describe("getUsageSpikeIdempotencyKey", () => {
    it("produces a deterministic per-org-per-day key", () => {
      expect(getUsageSpikeIdempotencyKey("org-123", "2026-04-14")).toBe(
        "langfuse:cloud:usage-spike-alert:org-123:2026-04-14",
      );
    });
  });
});
