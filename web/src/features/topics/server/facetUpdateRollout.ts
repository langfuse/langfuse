import { prisma } from "@langfuse/shared/src/db";
import { logger, traceException } from "@langfuse/shared/src/server";
import {
  BUILT_IN_TOPIC_FACETS,
  latestReleasedBuiltInTopicFacetVersion,
} from "@langfuse/shared/topics";
import { applyTopicFacetUpdates } from "@langfuse/shared/topics/server";

/**
 * Moves built-in facets that lag the catalog to its newest version, for up to
 * `limit` projects. Going forward only: no trace is re-summarized, so it adds
 * no model cost. Updated projects drop out, so repeat calls until none remain.
 */
export async function rollOutTopicFacetUpdates({
  dryRun,
  limit,
  projectId,
  facetName,
}: {
  dryRun: boolean;
  limit: number;
  /** Only this project, e.g. to try the rollout on an own project first. */
  projectId?: string;
  /** Only this built-in facet, in lower case. */
  facetName?: string;
}) {
  const facets = await prisma.evaluator.findMany({
    where: {
      projectId,
      project: { deletedAt: null },
      type: "FACET",
      isBuiltIn: true,
      OR: BUILT_IN_TOPIC_FACETS.filter(
        ({ name }) => !facetName || name.toLowerCase() === facetName,
      ).map((facet) => ({
        name: facet.name,
        versions: {
          some: {},
          none: {
            version: {
              gte: latestReleasedBuiltInTopicFacetVersion(facet).version,
            },
          },
        },
      })),
    },
    select: { id: true, name: true, projectId: true },
    orderBy: [{ projectId: "asc" }, { id: "asc" }],
  });
  const pending = Map.groupBy(facets, (facet) => facet.projectId);
  const pendingFacets = Object.fromEntries(
    [...Map.groupBy(facets, (facet) => facet.name)].map(([name, rows]) => [
      name,
      rows.length,
    ]),
  );

  let updated = 0;
  const failedProjectIds: string[] = [];
  for (const [id, rows] of dryRun ? [] : [...pending].slice(0, limit)) {
    try {
      await applyTopicFacetUpdates({
        projectId: id,
        facetIds: rows.map((facet) => facet.id),
        mode: "going_forward",
      });
      updated++;
    } catch (error) {
      logger.error("[Topics] Facet update rollout failed for a project", {
        projectId: id,
        error,
      });
      traceException(error);
      failedProjectIds.push(id);
    }
  }
  return {
    dryRun,
    /** Before this call. */
    pendingProjects: pending.size,
    pendingFacets,
    updatedProjects: updated,
    failedProjectIds,
  };
}
