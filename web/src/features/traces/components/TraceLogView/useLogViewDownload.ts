/**
 * Hook for copy JSON functionality in LogView.
 *
 * Handles:
 * - Copy to clipboard (non-virtualized mode)
 * - Loading state management
 * - In-place copy confirmation / failure feedback
 */

import { useState, useCallback } from "react";
import { stringify } from "@langfuse/shared";
import { showToast } from "@/src/features/notifications/showToast";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { reportError } from "@/src/utils/reportError";
import {
  type LoadAllObservationIOResult,
  type ObservationIOData,
} from "./useLogViewAllObservationsIO";

export interface UseLogViewDownloadParams {
  /** Whether to use cached I/O only (vs loading all data) */
  isCacheOnly: boolean;
  /** Already loaded observation data (null if not loaded) */
  allObservationsData: ObservationIOData[] | null;
  /** Whether data is being loaded by useLogViewAllObservationsIO */
  isLoadingAllData: boolean;
  /** IDs of observations that failed to load */
  failedObservationIds: string[];
  /** Load all observation data (uses cache where available) */
  loadAllData: () => Promise<LoadAllObservationIOResult>;
  /** Build data from tree + cache without fetching (for cache-only mode) */
  buildDataFromCache: () => ObservationIOData[];
}

/**
 * Hook for managing copy JSON functionality.
 */
export function useLogViewDownload({
  isCacheOnly,
  allObservationsData,
  isLoadingAllData,
  failedObservationIds,
  loadAllData,
  buildDataFromCache,
}: UseLogViewDownloadParams) {
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [hasLoadFailed, setHasLoadFailed] = useState(false);
  const { copy, copyStatus } = useCopyToClipboard({ successDuration: 2_000 });

  // Copy JSON handler - uses cache only or loads all based on threshold.
  // Serializes through the shared stringify helper (not the raw
  // JSON.stringify) so \uXXXX escapes in string fields (e.g. Japanese
  // ingested with Python ensure_ascii=True) are decoded to real characters,
  // matching the server-side trace download route.
  const handleCopyJson = useCallback(async () => {
    setHasLoadFailed(false);

    const warnIfPartialLoad = (failedIds: string[]) => {
      if (failedIds.length === 0) return;
      showToast({
        type: "WARNING",
        title: `Copied to clipboard. ${failedIds.length} observation${failedIds.length === 1 ? "" : "s"} failed to load and ${failedIds.length === 1 ? "is" : "are"} missing I/O data.`,
        analytics: {
          operation: "trace_log.copy",
          errorOrigin: "backend",
          errorCategory: "transient",
        },
      });
    };

    if (isCacheOnly) {
      // Cache-only mode: build from tree + cache (no fetching)
      setIsActionLoading(true);
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        let serialized: string;
        try {
          serialized = stringify(buildDataFromCache(), undefined, 2);
        } catch (error) {
          reportError(error, { area: "trace-log" });
          setHasLoadFailed(true);
          return;
        }
        await copy(serialized);
      } catch {
        // Clipboard failure is reflected inline via copyStatus.
      } finally {
        setIsActionLoading(false);
      }
      return;
    }

    if (allObservationsData) {
      let serialized: string;
      try {
        serialized = stringify(allObservationsData, undefined, 2);
      } catch (error) {
        reportError(error, { area: "trace-log" });
        setHasLoadFailed(true);
        return;
      }
      try {
        await copy(serialized);
        warnIfPartialLoad(failedObservationIds);
      } catch {
        // Clipboard failure is reflected inline via copyStatus.
      }
      return;
    }

    setIsActionLoading(true);
    try {
      let serialized: string;
      let loadFailures: string[];
      try {
        const result = await loadAllData();
        serialized = stringify(result.data, undefined, 2);
        loadFailures = result.failedObservationIds;
      } catch (error) {
        reportError(error, { area: "trace-log" });
        setHasLoadFailed(true);
        return;
      }
      await copy(serialized);
      warnIfPartialLoad(loadFailures);
    } catch {
      // Clipboard failure is reflected inline via copyStatus.
    } finally {
      setIsActionLoading(false);
    }
  }, [
    isCacheOnly,
    allObservationsData,
    loadAllData,
    buildDataFromCache,
    failedObservationIds,
    copy,
  ]);

  const effectiveCopyStatus = hasLoadFailed
    ? ({ kind: "failed" } as const)
    : copyStatus;

  return {
    handleCopyJson,
    isActionLoading: isActionLoading || isLoadingAllData,
    copyStatus: effectiveCopyStatus,
  };
}
