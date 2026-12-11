import { useCallback } from "react";
import { isCancelledError, useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import {
  filterAndValidateDbScoreList,
  ScoreDataTypeArray,
} from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { toDomainArrayWithStringifiedMetadata } from "@/src/utils/clientSideDomainTypes";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";

function isQueryCancelledError(error: unknown): boolean {
  return (
    isCancelledError(error) ||
    (error instanceof Error && error.message === "CancelledError")
  );
}

export function useRefreshTraceScores({
  projectId,
  traceId,
  sessionId,
}: {
  projectId: string;
  traceId: string;
  sessionId: string | null | undefined;
}) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();
  const { isV4 } = useReadPath();

  return useCallback(async () => {
    if (
      isV4 &&
      sessionId &&
      utils.sessions.observationsForSessionFromEvents.getData({
        projectId,
        sessionId,
      })
    ) {
      try {
        // Fetch on { projectId, traceId } so we do not join the timestamped
        // observer in useEventsTraceData. Cancel that in-flight query (silent)
        // so it cannot overwrite, then write this result into every partial
        // match.
        const refreshed = await utils.events.scoresForTrace.fetch(
          { projectId, traceId },
          { staleTime: 0 },
        );
        const validated = filterAndValidateDbScoreList({
          scores: refreshed,
          dataTypes: ScoreDataTypeArray,
        });
        await utils.events.scoresForTrace.cancel(
          { projectId, traceId },
          { silent: true },
        );
        // Native QueryClient API: first arg is filters, second is the updater.
        // Partial-match the tRPC key so the timestamped observer in
        // useEventsTraceData receives the same payload as this fetch.
        queryClient.setQueriesData(
          {
            queryKey: getQueryKey(
              api.events.scoresForTrace,
              { projectId, traceId },
              "query",
            ),
          },
          () => refreshed,
        );
        utils.sessions.observationsForSessionFromEvents.setData(
          { projectId, sessionId },
          (data) =>
            data && {
              ...data,
              scores: [
                ...data.scores.filter((score) => score.traceId !== traceId),
                ...toDomainArrayWithStringifiedMetadata(
                  validated.filter((score) => score.dataType !== "CORRECTION"),
                ),
              ],
              corrections: [
                ...data.corrections.filter(
                  (score) => score.traceId !== traceId,
                ),
                ...validated.filter((score) => score.dataType === "CORRECTION"),
              ],
            },
        );
      } catch (error) {
        if (isQueryCancelledError(error)) {
          return;
        }
        throw error;
      }
      return;
    }
    utils.traces.byIdWithObservationsAndScores.invalidate({
      projectId,
      traceId,
    });
    utils.events.scoresForTrace.invalidate({ projectId, traceId });
  }, [projectId, traceId, sessionId, isV4, utils, queryClient]);
}
