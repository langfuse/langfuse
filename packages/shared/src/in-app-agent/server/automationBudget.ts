import { type Prisma } from "../../db";

export const HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS = 20;
export const HALO_AUTOMATION_ORG_RUNS_PER_DAY = 100;
const DAY_MS = 24 * 60 * 60 * 1_000;

// The organization lock must be held until the claim transaction commits.
export async function checkHaloAutomationBudget(
  tx: Prisma.TransactionClient,
  projectId: string,
  now: Date,
  { lock = true } = {},
) {
  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: { orgId: true },
  });
  if (!project) return "PROJECT_UNAVAILABLE";

  if (lock) {
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${project.orgId} FOR NO KEY UPDATE`;
  }
  const orgRuns = {
    project: { orgId: project.orgId },
    haloAutomationRunId: { not: null },
  };
  const activeRuns = await tx.inAppAgentRun.findMany({
    where: { ...orgRuns, finishedAt: null },
    select: { id: true },
    take: HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS,
  });
  if (activeRuns.length >= HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS) {
    return "ORG_CONCURRENCY_LIMIT";
  }

  const recentRuns = await tx.inAppAgentRun.findMany({
    where: { ...orgRuns, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
    select: { id: true },
    take: HALO_AUTOMATION_ORG_RUNS_PER_DAY,
  });
  if (recentRuns.length >= HALO_AUTOMATION_ORG_RUNS_PER_DAY) {
    return "ORG_DAILY_BUDGET_EXHAUSTED";
  }
  return null;
}
