import { useMemo } from "react";
import { StringParam, useQueryParam } from "use-query-params";

import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { showToast } from "@/src/features/notifications/showToast";
import { TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD } from "@/src/features/traces/constants/traceDownloadConfig";
import {
  downloadLegacyTraceAsJson,
  downloadServerTraceAsJson,
} from "@/src/features/traces/fns/downloadTrace";
import { dedupeObservationsById } from "@/src/features/traces/fns/treeBuilding";
import { useSelectedObservation } from "@/src/features/traces/hooks/useSelectedObservation";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";
import { type ObservationReturnTypeWithMetadata } from "@/src/server/api/routers/traces";

export function useDownloadTraceAsJson({
  trace,
  observations: loadedObservations,
  traceContext,
  isPlaceholderData = false,
}: {
  trace: { id: string; projectId: string; [key: string]: unknown };
  observations: ObservationReturnTypeWithMetadata[];
  traceContext: "fullscreen" | "peek" | "annotation";
  /**
   * The URL already names the next observation while `trace` is still the
   * previous one. A by-id fetch in that window is scoped to the wrong trace.
   */
  isPlaceholderData?: boolean;
}) {
  const { isV4 } = useReadPath();
  const capture = usePostHogClientCapture();
  const [selectedObservationId] = useQueryParam("observation", StringParam);
  const selected = useSelectedObservation({
    selectedNodeId: selectedObservationId ?? null,
    traceId: trace.id,
    projectId: trace.projectId,
    observations: loadedObservations,
    enabled: !isPlaceholderData,
  });
  const detachedObservation =
    selected.kind === "observation" && selected.isOutsideLoadedList
      ? selected.observation
      : null;
  const observations = useMemo(
    () =>
      dedupeObservationsById(
        detachedObservation
          ? [...loadedObservations, detachedObservation]
          : loadedObservations,
      ),
    [loadedObservations, detachedObservation],
  );

  const omitsLargeFields =
    isV4 && observations.length >= TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD;

  const [handleDownload, isDownloading] =
    useWatchedPromiseCallback(async () => {
      capture("trace_detail:download_button_click", { traceContext, isV4 });
      try {
        if (!isV4) {
          downloadLegacyTraceAsJson({ trace, observations });
          return;
        }

        await downloadServerTraceAsJson({
          traceId: trace.id,
          projectId: trace.projectId,
        });
      } catch (error) {
        showToast({
          type: "ERROR",
          title:
            error instanceof Error
              ? error.message
              : "Failed to download trace JSON",
          analytics: {
            operation: "trace.download",
            errorOrigin: isV4 ? "network" : "frontend",
            errorCategory: isV4 ? "transient" : "internal",
          },
        });
      }
    }, [isV4, observations, trace, capture, traceContext]);

  return {
    handleDownload,
    isDownloading,
    omitsLargeFields,
  };
}
