import { type ObservationType, LangfuseNotFoundError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  getObservationByIdFromEventsTable,
  getObservationsById,
  getTraceMetadataByIdsFromEvents,
  getTracesByIds,
  logger,
} from "@langfuse/shared/src/server";
import { z } from "zod";

export const ResolveReportEntityLinksInputSchema = z.strictObject({
  projectId: z.string(),
  readPath: z.enum(["v3", "v4"]).optional(),
  traceIds: z.array(z.string().min(1).max(256)).max(50).default([]),
  observations: z
    .array(
      z.strictObject({
        observationId: z.string().min(1).max(256),
        traceId: z.string().min(1).max(256),
      }),
    )
    .max(50)
    .default([]),
  skillRefs: z.array(z.string().min(1).max(256)).max(50).default([]),
});

export type ResolvedReportEntityLinks = {
  traces: Record<string, string>;
  observations: Record<
    string,
    { name: string | null; type: ObservationType | null }
  >;
  skills: Record<string, string>;
};

export async function resolveReportEntityLinks(params: {
  projectId: string;
  useV4: boolean;
  canReadTraces: boolean;
  canReadSkills: boolean;
  traceIds: string[];
  observations: Array<{ observationId: string; traceId: string }>;
  skillRefs: string[];
}): Promise<ResolvedReportEntityLinks> {
  const {
    projectId,
    useV4,
    canReadTraces,
    canReadSkills,
    traceIds,
    observations,
    skillRefs,
  } = params;

  const uniqueTraceIds = Array.from(new Set(traceIds));
  const uniqueObservations = Array.from(
    new Map(
      observations.map((item) => [item.observationId, item] as const),
    ).values(),
  );
  const uniqueSkillRefs = Array.from(new Set(skillRefs));

  const [traces, resolvedObservations, skills] = await Promise.all([
    canReadTraces && uniqueTraceIds.length > 0
      ? resolveTraceNames(projectId, uniqueTraceIds, useV4).catch((error) => {
          logger.warn("Failed to resolve report trace link titles", {
            projectId,
            error,
          });
          return {};
        })
      : Promise.resolve<Record<string, string>>({}),
    canReadTraces && uniqueObservations.length > 0
      ? resolveObservations(projectId, uniqueObservations, useV4).catch(
          (error) => {
            logger.warn("Failed to resolve report observation link titles", {
              projectId,
              error,
            });
            return {};
          },
        )
      : Promise.resolve<
          Record<string, { name: string | null; type: ObservationType | null }>
        >({}),
    canReadSkills && uniqueSkillRefs.length > 0
      ? resolveSkillNames(projectId, uniqueSkillRefs).catch((error) => {
          logger.warn("Failed to resolve report skill link titles", {
            projectId,
            error,
          });
          return {};
        })
      : Promise.resolve<Record<string, string>>({}),
  ]);

  return {
    traces,
    observations: resolvedObservations,
    skills,
  };
}

async function resolveTraceNames(
  projectId: string,
  traceIds: string[],
  useV4: boolean,
): Promise<Record<string, string>> {
  if (useV4) {
    const rows = await getTraceMetadataByIdsFromEvents({
      projectId,
      traceIds,
    });
    const result: Record<string, string> = {};
    for (const row of rows) {
      if (row.name) result[row.id] = row.name;
    }
    return result;
  }

  const rows = await getTracesByIds(traceIds, projectId);
  const result: Record<string, string> = {};
  for (const row of rows) {
    if (row.name) result[row.id] = row.name;
  }
  return result;
}

async function resolveObservations(
  projectId: string,
  observations: Array<{ observationId: string; traceId: string }>,
  useV4: boolean,
): Promise<
  Record<string, { name: string | null; type: ObservationType | null }>
> {
  if (useV4) {
    const entries = await Promise.all(
      observations.map(async ({ observationId, traceId }) => {
        try {
          const observation = await getObservationByIdFromEventsTable({
            id: observationId,
            traceId,
            projectId,
            fetchWithInputOutput: false,
            preferredClickhouseService: "EventsReadOnly",
          });
          if (!observation) return null;
          return [
            observationId,
            {
              name: observation.name ?? null,
              type: observation.type ?? null,
            },
          ] as const;
        } catch (error) {
          if (!(error instanceof LangfuseNotFoundError)) {
            logger.warn("Failed to resolve report observation link title", {
              projectId,
              observationId,
              error,
            });
          }
          return null;
        }
      }),
    );
    const result: Record<
      string,
      { name: string | null; type: ObservationType | null }
    > = {};
    for (const entry of entries) {
      if (entry) result[entry[0]] = entry[1];
    }
    return result;
  }

  const rows = await getObservationsById(
    observations.map(({ observationId }) => observationId),
    projectId,
    false,
  );
  const result: Record<
    string,
    { name: string | null; type: ObservationType | null }
  > = {};
  for (const row of rows) {
    result[row.id] = {
      name: row.name ?? null,
      type: row.type ?? null,
    };
  }
  return result;
}

async function resolveSkillNames(
  projectId: string,
  skillRefs: string[],
): Promise<Record<string, string>> {
  const rows = await prisma.skill.findMany({
    where: {
      projectId,
      OR: [{ name: { in: skillRefs } }, { id: { in: skillRefs } }],
    },
    select: { id: true, name: true },
  });
  const result: Record<string, string> = {};
  for (const row of rows) {
    result[row.id] = row.name;
    result[row.name] = row.name;
  }
  return result;
}
