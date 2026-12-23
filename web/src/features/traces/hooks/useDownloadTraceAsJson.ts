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
}: {
  trace: { id: string; projectId: string; [key: string]: unknown };
  observations: ObservationReturnTypeWithMetadata[];
  traceContext: "fullscreen" | "peek" | "annotation";
}) {
  const { isV4 } = useReadPath();
  const capture = usePostHogClientCapture();
  const [selectedObservationId] = useQueryParam("observation", StringParam);
  const selected = useSelectedObservation({
    selectedNodeId: selectedObservationId ?? null,
    traceId: trace.id,
    projectId: trace.projectId,
    observations: loadedObservations,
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
    status: TraceJsonCopyStatus;
  } | null>(null);
  const copyStatus: TraceJsonCopyStatus =
    copyState?.traceId === trace.id ? copyState.status : { kind: "idle" };
  const inFlightRef = useRef(false);
  const observedCopyRef = useRef<Promise<void> | null>(null);
  const requestIdRef = useRef(0);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const traceIdRef = useRef(trace.id);
  if (traceIdRef.current !== trace.id) {
    traceIdRef.current = trace.id;
    requestIdRef.current += 1;
    inFlightRef.current = false;
  }

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyJson = useCallback(() => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    const traceId = trace.id;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setCopyState({ traceId, status: { kind: "copying" } });

    // Start the clipboard write in this turn. Awaiting the download first
    // drops the user gesture Safari needs for ClipboardItem.
    const pending = isV4
      ? copyServerTraceJson({ traceId, projectId: trace.projectId })
      : copyLegacyTraceJson({ trace, observations });

    observedCopyRef.current = pending.then(
      () => {
        if (requestIdRef.current !== requestId) return;
        inFlightRef.current = false;
        if (!isMountedRef.current) return;
        capture("trace_detail:copy_json", {
          traceContext,
          isV4,
          outcome: "copied",
        });
        setCopyState({ traceId, status: { kind: "copied" } });
        resetTimerRef.current = setTimeout(() => {
          resetTimerRef.current = null;
          if (!isMountedRef.current) return;
          setCopyState((current) =>
            current?.traceId === traceId && current.status.kind === "copied"
              ? { traceId, status: { kind: "idle" } }
              : current,
          );
        }, COPIED_CONFIRMATION_MS);
      },
      (error: unknown) => {
        if (requestIdRef.current !== requestId) return;
        inFlightRef.current = false;
        if (!isMountedRef.current) return;
        // A newer copy aborted this write. Leave the row idle; the other
        // copy owns the clipboard and the confirmation.
        if (isAbortError(error)) {
          setCopyState((current) =>
            current?.traceId === traceId && current.status.kind === "copying"
              ? { traceId, status: { kind: "idle" } }
              : current,
          );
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
          status: {
            kind: "failed",
            message: tooLarge
              ? TRACE_JSON_COPY_TOO_LARGE_MESSAGE
              : TRACE_JSON_COPY_FAILED_MESSAGE,
          },
        });
      },
    );
  }, [capture, isV4, observations, trace, traceContext]);

  return {
    handleDownload,
    isDownloading,
    omitsLargeFields,
    handleCopyJson,
    copyStatus,
  };
}
