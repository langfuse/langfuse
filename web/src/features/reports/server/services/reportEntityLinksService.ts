import { type ObservationType, ObservationTypeDomain } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  getObservationMetadataByIdsFromEvents,
  getObservationsById,
  getTraceMetadataByIdsFromEvents,
  getTraceNamesByIds,
  logger,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { collectReportBlockLinkHrefs } from "../../fns/collectReportBlockLinkHrefs";
import {
  parseReportLink,
  type ReportLinkContext,
} from "../../fns/parseReportLink";
import { StoredReportBlockSchema } from "../../schema";

const MAX_ENTITY_LINKS_PER_TYPE = 50;
const DEFAULT_ENTITY_LINK_TIMEOUT_MS = 1_500;

export type ResolvedReportEntityLinks = {
  traces: Record<string, string>;
  observations: Record<
    string,
    { name: string | null; type: ObservationType | null }
  >;
  skills: Record<string, string>;
};

export const EMPTY_RESOLVED_REPORT_ENTITY_LINKS: ResolvedReportEntityLinks = {
  traces: {},
  observations: {},
  skills: {},
};

export function getReportAppOrigin(): string | undefined {
  const raw = env.NEXTAUTH_URL?.trim();
  if (!raw) return undefined;
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(candidate).origin;
  } catch {
    return undefined;
  }
}

export function extractReportBlockEntityRefs(
  blocks: unknown,
  context: ReportLinkContext,
): {
  traceIds: string[];
  observations: Array<{ observationId: string; traceId: string }>;
  skillRefs: string[];
} {
  if (!Array.isArray(blocks)) {
    return { traceIds: [], observations: [], skillRefs: [] };
  }

  const traceIds = new Set<string>();
  const observations = new Map<
    string,
    { observationId: string; traceId: string }
  >();
  const skillRefs = new Set<string>();

  for (const rawBlock of blocks) {
    const parsed = StoredReportBlockSchema.safeParse(rawBlock);
    if (!parsed.success) continue;
    for (const { href } of collectReportBlockLinkHrefs([parsed.data])) {
      const link = parseReportLink(href, context);
      if (link.kind === "trace" && traceIds.size < MAX_ENTITY_LINKS_PER_TYPE) {
        traceIds.add(link.traceId);
      } else if (
        link.kind === "observation" &&
        observations.size < MAX_ENTITY_LINKS_PER_TYPE
      ) {
        observations.set(link.observationId, {
          observationId: link.observationId,
          traceId: link.traceId,
        });
      } else if (
        link.kind === "skill" &&
        skillRefs.size < MAX_ENTITY_LINKS_PER_TYPE
      ) {
        skillRefs.add(link.skillRef);
      }
    }
  }

  return {
    traceIds: Array.from(traceIds),
    observations: Array.from(observations.values()),
    skillRefs: Array.from(skillRefs),
  };
}

async function withTimeoutFallback<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
  onTimeout: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          onTimeout();
          resolve(fallback);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function resolveReportEntityLinks(params: {
  projectId: string;
  useV4: boolean;
  canReadTraces: boolean;
  canReadSkills: boolean;
  traceIds: string[];
  observations: Array<{ observationId: string; traceId: string }>;
  skillRefs: string[];
  timeoutMs?: number;
}): Promise<ResolvedReportEntityLinks> {
  const {
    projectId,
    useV4,
    canReadTraces,
    canReadSkills,
    traceIds,
    observations,
    skillRefs,
    timeoutMs = DEFAULT_ENTITY_LINK_TIMEOUT_MS,
  } = params;

  const uniqueTraceIds = Array.from(new Set(traceIds));
  const uniqueObservations = Array.from(
    new Map(
      observations.map((item) => [item.observationId, item] as const),
    ).values(),
  );
  const uniqueSkillRefs = Array.from(new Set(skillRefs));

  if (
    (!canReadTraces ||
      (uniqueTraceIds.length === 0 && uniqueObservations.length === 0)) &&
    (!canReadSkills || uniqueSkillRefs.length === 0)
  ) {
    return EMPTY_RESOLVED_REPORT_ENTITY_LINKS;
  }

  const [traces, resolvedObservations, skills] = await Promise.all([
    canReadTraces && uniqueTraceIds.length > 0
      ? withTimeoutFallback(
          resolveTraceNames(projectId, uniqueTraceIds, useV4).catch((error) => {
            logger.warn("Failed to resolve report trace link titles", {
              projectId,
              error,
            });
            return {};
          }),
          timeoutMs,
          {},
          () => {
            logger.warn("Timed out resolving report trace link titles", {
              projectId,
              timeoutMs,
            });
          },
        )
      : Promise.resolve<Record<string, string>>({}),
    canReadTraces && uniqueObservations.length > 0
      ? withTimeoutFallback(
          resolveObservations(projectId, uniqueObservations, useV4).catch(
            (error) => {
              logger.warn("Failed to resolve report observation link titles", {
                projectId,
                error,
              });
              return {};
            },
          ),
          timeoutMs,
          {},
          () => {
            logger.warn("Timed out resolving report observation link titles", {
              projectId,
              timeoutMs,
            });
          },
        )
      : Promise.resolve<
          Record<string, { name: string | null; type: ObservationType | null }>
        >({}),
    canReadSkills && uniqueSkillRefs.length > 0
      ? withTimeoutFallback(
          resolveSkillNames(projectId, uniqueSkillRefs).catch((error) => {
            logger.warn("Failed to resolve report skill link titles", {
              projectId,
              error,
            });
            return {};
          }),
          timeoutMs,
          {},
          () => {
            logger.warn("Timed out resolving report skill link titles", {
              projectId,
              timeoutMs,
            });
          },
        )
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

  const rows = await getTraceNamesByIds(traceIds, projectId);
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
    const requestedKeys = new Set(
      observations.map(
        ({ observationId, traceId }) => `${traceId}\u0000${observationId}`,
      ),
    );
    const rows = await getObservationMetadataByIdsFromEvents({
      projectId,
      observations: observations.map(({ observationId, traceId }) => ({
        id: observationId,
        traceId,
      })),
    });
    const result: Record<
      string,
      { name: string | null; type: ObservationType | null }
    > = {};
    for (const row of rows) {
      if (!requestedKeys.has(`${row.trace_id}\u0000${row.id}`)) continue;
      const parsedType = ObservationTypeDomain.safeParse(row.type);
      result[row.id] = {
        name: row.name ?? null,
        type: parsedType.success ? parsedType.data : null,
      };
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
