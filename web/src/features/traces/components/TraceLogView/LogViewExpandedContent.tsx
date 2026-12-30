/**
 * LogViewExpandedContent - Content shown when a log view row is expanded.
 *
 * Only renders the I/O data (PrettyJsonView), not the header row.
 * The header row is handled by JSONTableView.
 */

import { PrettyJsonView } from "@/src/components/ui/PrettyJsonView";
import { memo, useMemo } from "react";

import { type TreeNode } from "@/src/features/traces/types/treeNode";
import { useLogViewObservationIO } from "./useLogViewObservationIO";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import {
  type JsonViewPreference,
  toPrettyOrJsonView,
} from "@/src/components/ui/jsonViewPreference";

export interface LogViewExpandedContentProps {
  node: TreeNode;
  traceId: string;
  projectId: string;
  currentView?: JsonViewPreference;
  /** Optional external expansion state for JSON tree (non-virtualized mode) */
  externalExpansionState?: Record<string, boolean> | boolean;
  /** Callback when expansion state changes (non-virtualized mode) */
  onExternalExpansionChange?: (
    expansion: Record<string, boolean> | boolean,
  ) => void;
}

function renderEmptyPayloadError({
  isUnavailable,
  isTooLarge,
  isRetrying,
  onRetry,
}: {
  isUnavailable: boolean;
  isTooLarge: boolean;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  if (isUnavailable) {
    return (
      <InlineErrorState
        message="This observation isn't available"
        description="It may still be processing or was deleted."
        onRetry={onRetry}
        isRetrying={isRetrying}
      />
    );
  }
  if (isTooLarge) {
    return (
      <p role="status" className="text-muted-foreground text-xs">
        This observation is too large to show here
      </p>
    );
  }
  return (
    <InlineErrorState
      message="Couldn't load this observation"
      onRetry={onRetry}
      isRetrying={isRetrying}
    />
  );
}

/**
 * Expanded content with full observation data as JSON.
 * Fetches observation data lazily when mounted.
 */
export const LogViewExpandedContent = memo(function LogViewExpandedContent({
  node,
  traceId,
  projectId,
  currentView = "pretty",
  externalExpansionState,
  onExternalExpansionChange,
}: LogViewExpandedContentProps) {
  // Fetch I/O data lazily
  const {
    data,
    isLoading,
    isError,
    isUnavailable,
    isTooLarge,
    isRetrying,
    refetch,
  } = useLogViewObservationIO({
    observationId: node.observationId ?? node.id,
    traceId: node.traceId ?? traceId,
    projectId,
    startTime: node.startTime,
    enabled: true, // Always enabled when mounted (row is expanded)
  });

  // Build JSON object with all observation properties
  const jsonData = useMemo(() => {
    if (!data) return null;

    // Filter out null/undefined values for cleaner display
    const result: Record<string, unknown> = {};

    if (data.input !== null && data.input !== undefined) {
      result.input = data.input;
    }
    if (data.output !== null && data.output !== undefined) {
      result.output = data.output;
    }
    if (data.metadata !== null && data.metadata !== undefined) {
      result.metadata = data.metadata;
    }

    return Object.keys(result).length > 0 ? result : null;
  }, [data]);

  const hasLoadedData = data !== undefined;

  return (
    <div className="w-full">
      {isLoading && (
        <div className="flex items-center justify-center py-4">
          <Spinner size="sm" variant="muted" />
          <span className="text-muted-foreground ml-2 text-xs">Loading...</span>
        </div>
      )}

      {isError && !hasLoadedData && (
        <div className="flex w-full items-center px-6 py-3">
          {renderEmptyPayloadError({
            isUnavailable,
            isTooLarge,
            isRetrying,
            onRetry: refetch,
          })}
        </div>
      )}

      {isError && hasLoadedData && (
        <div className="flex w-full items-center px-6 pt-2">
          {isTooLarge ? (
            <p role="status" className="text-muted-foreground text-xs">
              This observation is too large to show here
            </p>
          ) : (
            <InlineErrorState
              message="Couldn't refresh this observation"
              onRetry={refetch}
              isRetrying={isRetrying}
            />
          )}
        </div>
      )}

      {jsonData && !isLoading && (
        <div className="w-full [&_.border]:border-0 [&_.io-message-content]:p-0 [&_.rounded-sm]:rounded-none [&_td:first-child]:pl-6 [&_th]:h-6 [&_th]:text-xs [&_th:first-child]:pl-6">
          <PrettyJsonView
            json={jsonData}
            currentView={toPrettyOrJsonView(currentView)}
            isLoading={false}
            showNullValues={false}
            externalExpansionState={externalExpansionState}
            onExternalExpansionChange={onExternalExpansionChange}
            stickyTopLevelKey={false}
            showObservationTypeBadge
            scrollable
          />
        </div>
      )}

      {!jsonData && !isLoading && (!isError || hasLoadedData) && (
        <div className="text-muted-foreground py-2 pl-6 text-xs">
          No input/output/metadata
        </div>
      )}
    </div>
  );
});
