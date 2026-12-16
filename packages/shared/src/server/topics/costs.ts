import { Prisma, prisma } from "../../db";
import { traceException } from "../instrumentation";
import { logger } from "../logger";
import {
  getTopicRuleProcessingCosts,
  getTopicRunNamingCosts,
} from "./clickhouse";
import { topicRuleWhere } from "./processing-gate";

/** Attribute each version's naming cost to the map or snapshot that owned its creating run. */
async function getNamingCostsByOwner(
  projectId: string,
  owner: "ruleId" | "batchActionId",
  ids: string[],
): Promise<Record<string, number>> {
  if (ids.length === 0) return {};
  try {
    const column =
      owner === "ruleId" ? Prisma.sql`rule_id` : Prisma.sql`batch_action_id`;
    // The merge judge's cost is kept on the run: a refit can judge without creating a topic version.
    const runs = await prisma.$queryRaw<
      { id: string; ownerId: string; judgeCost: string | null }[]
    >`
      SELECT id, ${column} AS "ownerId", config #>> '{merge,costDetails,total}' AS "judgeCost"
      FROM topic_clustering_runs
      WHERE project_id = ${projectId} AND ${column} IN (${Prisma.join(ids)})`;
    const costs = await getTopicRunNamingCosts(
      projectId,
      runs.map((run) => run.id),
    );
    const totals = new Map<string, Prisma.Decimal>();
    for (const run of runs) {
      const cost = costs[run.id];
      if (cost == null && run.judgeCost == null) continue;
      totals.set(
        run.ownerId,
        new Prisma.Decimal(cost ?? 0)
          .plus(run.judgeCost ?? 0)
          .plus(totals.get(run.ownerId) ?? 0),
      );
    }
    return Object.fromEntries(
      Array.from(totals, ([id, total]) => [id, total.toNumber()]),
    );
  } catch (error) {
    traceException(error);
    logger.warn("Failed to read Topics naming costs", {
      projectId,
      owner,
      error,
    });
    return {};
  }
}

export function getTopicExecutionNamingCosts(
  projectId: string,
  executionIds: string[],
) {
  return getNamingCostsByOwner(projectId, "batchActionId", executionIds);
}

export async function getTopicRuleMapCosts(
  projectId: string,
): Promise<Record<string, number | null>> {
  const rules = await prisma.evaluationRule.findMany({
    where: topicRuleWhere(projectId),
    select: { id: true },
  });
  const ids = rules.map((rule) => rule.id);
  const [processing, naming] = await Promise.all([
    getTopicRuleProcessingCosts(projectId, ids),
    getNamingCostsByOwner(projectId, "ruleId", ids),
  ]);
  return Object.fromEntries(
    ids.map((id) => {
      const summary = processing[id];
      const names = naming[id];
      return [
        id,
        summary == null && names == null
          ? null
          : new Prisma.Decimal(summary ?? 0).plus(names ?? 0).toNumber(),
      ];
    }),
  );
}
