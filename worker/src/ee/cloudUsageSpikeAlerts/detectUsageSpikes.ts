import type { UsageSpikeProjectContributor } from "@langfuse/shared/src/server";

export interface DailyProjectUsageRow {
  bucket: Date;
  projectId: string;
  count: number;
}

export interface EligibleOrgForSpikeDetection {
  id: string;
  name: string;
  projects: Array<{ id: string; name: string }>;
}

export interface DetectedUsageSpike {
  orgId: string;
  orgName: string;
  evaluatedDateUtc: string;
  lastDayUnits: number;
  baselineDailyAvg: number;
  baselineDays: number;
  spikeMultiple: number | null;
  topProjects: UsageSpikeProjectContributor[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Computes the UTC window for spike detection relative to `now`:
 * - `lastDay`: the most recent complete UTC day `[yesterday 00:00Z, today 00:00Z)`
 * - `baseline`: the `baselineDays` complete UTC days immediately before `lastDay`
 */
export function computeUsageSpikeWindow(now: Date, baselineDays: number) {
  const lastDayEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const lastDayStart = new Date(lastDayEnd.getTime() - MS_PER_DAY);
  const baselineStart = new Date(
    lastDayStart.getTime() - baselineDays * MS_PER_DAY,
  );
  const evaluatedDateUtc = lastDayStart.toISOString().slice(0, 10);

  return {
    lastDayStart,
    lastDayEnd,
    baselineStart,
    evaluatedDateUtc,
  };
}

/**
 * Pure spike detector: compares each eligible paying org's last-day billable
 * units against its trailing `baselineDays` daily average.
 *
 * Triggers when:
 * - `lastDayUnits >= minUnits`, AND
 * - `baselineDailyAvg === 0` (sudden usage after zero baseline) OR
 *   `lastDayUnits >= baselineDailyAvg * multiplier`
 */
export function detectOrgUsageSpikes({
  orgs,
  dailyCounts,
  lastDayStart,
  baselineStart,
  baselineDays,
  multiplier,
  minUnits,
  topProjectsLimit = 5,
}: {
  orgs: EligibleOrgForSpikeDetection[];
  dailyCounts: DailyProjectUsageRow[];
  lastDayStart: Date;
  baselineStart: Date;
  baselineDays: number;
  multiplier: number;
  minUnits: number;
  topProjectsLimit?: number;
}): DetectedUsageSpike[] {
  const lastDayMs = lastDayStart.getTime();
  const baselineStartMs = baselineStart.getTime();
  const evaluatedDateUtc = lastDayStart.toISOString().slice(0, 10);

  // Map projectId -> { lastDay, baselineTotal }
  const projectUsage = new Map<
    string,
    { lastDay: number; baselineTotal: number }
  >();

  for (const row of dailyCounts) {
    const bucketMs = row.bucket.getTime();
    if (bucketMs < baselineStartMs || bucketMs > lastDayMs) {
      continue;
    }

    let entry = projectUsage.get(row.projectId);
    if (!entry) {
      entry = { lastDay: 0, baselineTotal: 0 };
      projectUsage.set(row.projectId, entry);
    }

    if (bucketMs === lastDayMs) {
      entry.lastDay += row.count;
    } else if (bucketMs >= baselineStartMs && bucketMs < lastDayMs) {
      entry.baselineTotal += row.count;
    }
  }

  const spikes: DetectedUsageSpike[] = [];

  for (const org of orgs) {
    let lastDayUnits = 0;
    let baselineTotal = 0;
    const projectContributions: Array<{
      projectId: string;
      projectName: string;
      units: number;
    }> = [];

    for (const project of org.projects) {
      const usage = projectUsage.get(project.id);
      if (!usage) continue;

      lastDayUnits += usage.lastDay;
      baselineTotal += usage.baselineTotal;

      if (usage.lastDay > 0) {
        projectContributions.push({
          projectId: project.id,
          projectName: project.name,
          units: usage.lastDay,
        });
      }
    }

    if (lastDayUnits < minUnits || lastDayUnits <= 0) {
      continue;
    }

    const baselineDailyAvg = baselineTotal / baselineDays;
    const exceedsMultiple =
      baselineDailyAvg === 0 || lastDayUnits >= baselineDailyAvg * multiplier;

    if (!exceedsMultiple) {
      continue;
    }

    const spikeMultiple =
      baselineDailyAvg > 0 ? lastDayUnits / baselineDailyAvg : null;

    const topProjects: UsageSpikeProjectContributor[] = projectContributions
      .sort((a, b) => b.units - a.units)
      .slice(0, topProjectsLimit)
      .map((p) => ({
        projectId: p.projectId,
        projectName: p.projectName,
        units: p.units,
        sharePercent: (p.units / lastDayUnits) * 100,
      }));

    spikes.push({
      orgId: org.id,
      orgName: org.name,
      evaluatedDateUtc,
      lastDayUnits,
      baselineDailyAvg,
      baselineDays,
      spikeMultiple,
      topProjects,
    });
  }

  return spikes;
}
