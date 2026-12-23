import {
  CommentObjectType,
  type CreateCommentData,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { type z } from "zod";
import {
  checkObservationExists,
  getObservationIdentityByIdFromEventsTable,
  getTraceById,
  getTracesIdentifierForSession,
  logger,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";

type ObservationExistsCheck = {
  table: "events" | "observations";
  exists: (params: {
    id: string;
    projectId: string;
    startTime?: Date;
  }) => Promise<boolean>;
};

const eventsTablesCheck: ObservationExistsCheck = {
  table: "events",
  exists: async (params) => {
    try {
      await getObservationIdentityByIdFromEventsTable(params);
      return true;
    } catch (e) {
      if (e instanceof LangfuseNotFoundError) return false;
      throw e;
    }
  },
};

const observationsTableCheck: ObservationExistsCheck = {
  table: "observations",
  exists: checkObservationExists,
};

/**
 * The tables to search for a comment's observation, in order. An id lookup
 * prunes far better on the events tables than on legacy `observations`, so the
 * events tables come first wherever they are written. While legacy tables are
 * also written, they stay the fallback: rows reach the events tables minutes
 * later on the propagation path, and some never do.
 */
const observationExistsChecks = (
  v4BetaEnabled: boolean,
): ObservationExistsCheck[] => {
  if (v4BetaEnabled) return [eventsTablesCheck];
  switch (env.LANGFUSE_MIGRATION_V4_WRITE_MODE) {
    case "legacy":
      return [observationsTableCheck];
    case "dual":
      return [eventsTablesCheck, observationsTableCheck];
    case "events_only":
      return [eventsTablesCheck];
  }
};

const observationExists = async ({
  id,
  projectId,
  startTime,
  v4BetaEnabled,
}: {
  id: string;
  projectId: string;
  startTime?: Date;
  v4BetaEnabled: boolean;
}): Promise<boolean> => {
  const checks = observationExistsChecks(v4BetaEnabled);
  // A table whose lookup fails is not asked again, but the next table may
  // still find the observation. The failure surfaces only if none does, so an
  // outage of one table never reads as a missing observation.
  const failed = new Set<ObservationExistsCheck>();
  let failure: Error | undefined;
  // objectStartTime is a performance hint: it bounds each lookup so ClickHouse
  // can prune parts/partitions. After a miss in every table we retry
  // unbounded, so a wrong or stale hint only ever costs speed, never
  // correctness.
  const bounds = startTime ? [startTime, undefined] : [undefined];
  for (const bound of bounds) {
    for (const check of checks) {
      if (failed.has(check)) continue;
      try {
        if (await check.exists({ id, projectId, startTime: bound })) {
          return true;
        }
      } catch (error) {
        const lookupError =
          error instanceof Error ? error : new Error(String(error));
        failed.add(check);
        if (!failure) failure = lookupError;
        logger.warn("Comment target lookup failed", {
          projectId,
          table: check.table,
          error: lookupError.message,
        });
      }
    }
  }
  if (failure) throw failure;
  return false;
};

export const validateCommentReferenceObject = async ({
  ctx,
  input,
}: {
  ctx: any;
  input: z.infer<typeof CreateCommentData>;
}): Promise<{ errorMessage?: string }> => {
  const { objectId, objectType, projectId, objectStartTime } = input;

  let commentTarget;
  switch (objectType) {
    case CommentObjectType.OBSERVATION: {
      commentTarget = await observationExists({
        id: objectId,
        projectId,
        startTime: objectStartTime ?? undefined,
        v4BetaEnabled: ctx.session?.user?.v4BetaEnabled === true,
      });
      break;
    }
    case CommentObjectType.TRACE: {
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      commentTarget = await getTraceById({
        traceId: objectId,
        projectId,
      });
      break;
    }
    case CommentObjectType.SESSION: {
      commentTarget =
        // eslint-disable-next-line @typescript-eslint/no-deprecated
        (await getTracesIdentifierForSession(projectId, objectId)).shift();
      break;
    }
    case CommentObjectType.PROMPT: {
      commentTarget = await ctx.prisma.prompt.findFirst({
        where: {
          id: objectId,
          projectId,
        },
      });
      break;
    }
    default: {
      const _exhaustiveCheck: never = objectType;
      throw new Error(`Invalid object type for comment: ${objectType}`);
    }
  }

  return Boolean(commentTarget)
    ? {}
    : {
        errorMessage: `Reference object, ${objectType}: ${objectId} not found. Skipping comment creation.`,
      };
};
