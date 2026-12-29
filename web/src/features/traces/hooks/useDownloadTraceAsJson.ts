import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StringParam, useQueryParam } from "use-query-params";

import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { showToast } from "@/src/features/notifications/showToast";
import { TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD } from "@/src/features/traces/constants/traceDownloadConfig";
import {
  copyLegacyTraceJson,
  copyServerTraceJson,
  downloadLegacyTraceAsJson,
  downloadServerTraceAsJson,
  TRACE_JSON_COPY_FAILED_MESSAGE,
  TRACE_JSON_COPY_TOO_LARGE_MESSAGE,
  TraceJsonClipboardTooLargeError,
} from "@/src/features/traces/fns/downloadTrace";
import { dedupeObservationsById } from "@/src/features/traces/fns/treeBuilding";
import { useSelectedObservation } from "@/src/features/traces/hooks/useSelectedObservation";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";
import { type ObservationReturnTypeWithMetadata } from "@/src/server/api/routers/traces";

export type TraceJsonCopyStatus =
  | { kind: "idle" }
  | { kind: "copying" }
  | { kind: "copied" }
  | { kind: "failed"; message: string };

const COPIED_CONFIRMATION_MS = 2_000;

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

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

  const [copyState, setCopyState] = useState<{
    traceId: string;
    requestId: number;
    status: TraceJsonCopyStatus;
  } | null>(null);
  const copyStatus: TraceJsonCopyStatus =
    copyState?.traceId === trace.id ? copyState.status : { kind: "idle" };
  const nextRequestIdRef = useRef(0);
  const activeCopyRef = useRef<{ traceId: string; requestId: number } | null>(
    null,
  );
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyJson = useCallback(() => {
    const traceId = trace.id;
    if (activeCopyRef.current?.traceId === traceId) return;
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    const requestId = nextRequestIdRef.current + 1;
    nextRequestIdRef.current = requestId;
    activeCopyRef.current = { traceId, requestId };
    setCopyState({ traceId, requestId, status: { kind: "copying" } });

    const releaseIfStillCopying = () => {
      setCopyState((current) =>
        current?.requestId === requestId && current.status.kind === "copying"
          ? null
          : current,
      );
    };

    // Start the clipboard write in this turn. Awaiting the download first
    // drops the user gesture Safari needs for ClipboardItem.
    const pending = isV4
      ? copyServerTraceJson({ traceId, projectId: trace.projectId })
      : copyLegacyTraceJson({ trace, observations });

    pending
      .then(
        () => {
          if (activeCopyRef.current?.requestId !== requestId) {
            releaseIfStillCopying();
            return;
          }
          activeCopyRef.current = null;
          capture("trace_detail:copy_json", {
            traceContext,
            isV4,
            outcome: "copied",
          });
          setCopyState({ traceId, requestId, status: { kind: "copied" } });
          resetTimerRef.current = setTimeout(() => {
            resetTimerRef.current = null;
            setCopyState((current) =>
              current?.requestId === requestId &&
              current.status.kind === "copied"
                ? null
                : current,
            );
          }, COPIED_CONFIRMATION_MS);
        },
        (error: unknown) => {
          if (activeCopyRef.current?.requestId !== requestId) {
            releaseIfStillCopying();
            return;
          }
          activeCopyRef.current = null;
          if (isAbortError(error)) {
            releaseIfStillCopying();
            return;
          }
          const tooLarge = error instanceof TraceJsonClipboardTooLargeError;
          capture("trace_detail:copy_json", {
            traceContext,
            isV4,
            outcome: tooLarge ? "too_large" : "failed",
          });
          setCopyState({
            traceId,
            requestId,
            status: {
              kind: "failed",
              message: tooLarge
                ? TRACE_JSON_COPY_TOO_LARGE_MESSAGE
                : TRACE_JSON_COPY_FAILED_MESSAGE,
            },
          });
        },
      )
      .catch(() => {
        // The handlers above own the visible failure state.
      });
  }, [capture, isV4, observations, trace, traceContext]);

  return {
    handleDownload,
    isDownloading,
    omitsLargeFields,
    handleCopyJson,
    copyStatus,
  };
}
