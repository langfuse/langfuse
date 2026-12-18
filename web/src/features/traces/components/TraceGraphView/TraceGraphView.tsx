/**
 * TraceGraphView wrapper
 *
 * This component wraps the TraceGraphView from features/trace-graph-view/
 * Parent panels pass agent graph data when variant is ready.
 */

import { useCallback } from "react";
import { StringParam, useQueryParam } from "use-query-params";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { TraceGraphView as TraceGraphViewComponent } from "@/src/features/trace-graph-view/components/TraceGraphView";
import {
  type AgentGraphDataResponse,
  type GraphViewMode,
} from "@/src/features/trace-graph-view/types";
import { useViewPreferences } from "@/src/features/traces/contexts/ViewPreferencesProvider";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useTraceAnalyticsDimensions } from "@/src/features/traces/hooks/useTraceAnalyticsDimensions";
import { useTraceSearchMatches } from "@/src/features/traces/hooks/useTraceSearchMatches";
import { useSelection } from "../../contexts/SelectionProvider";

export type TraceGraphViewProps =
  | { variant: "loading" }
  | { variant: "too-large" }
  | { variant: "error"; onRetry: () => void; isRetrying?: boolean }
  | { variant: "ready"; agentGraphData: AgentGraphDataResponse[] };

function TraceGraphViewReady({
  agentGraphData,
}: {
  agentGraphData: AgentGraphDataResponse[];
}) {
  const {
    defaultObservationId,
    selectedNodeId,
    setSelectedNodeId,
    selectNode,
    selectionLocked,
  } = useSelection();
  const { graphViewMode, setGraphViewMode } = useViewPreferences();
  const [, setViewParam] = useQueryParam("view", StringParam);
  // The trace panel's search box, resolved by the same hook the Timeline reads.
  // The graph projects these observation ids onto its own nodes, which is
  // view-mode dependent and therefore its job, not this wrapper's.
  const search = useTraceSearchMatches();
  const capture = usePostHogClientCapture();
  const analyticsDimensions = useTraceAnalyticsDimensions();
  // Analytics live here (not in the feature component) so the feature module
  // stays free of trace-view context dependencies.
  const handleObservationSelect = useCallback(() => {
    capture("trace_detail:node_selected", {
      source: "graph",
      graphViewMode,
      ...analyticsDimensions,
    });
  }, [capture, graphViewMode, analyticsDimensions]);
  const handleViewModeChange = useCallback(
    (mode: GraphViewMode) => {
      // Clicking the already-active segment is a no-op — don't count it.
      if (mode !== graphViewMode) {
        capture("trace_detail:graph_mode_switch", {
          graphViewMode: mode,
          ...analyticsDimensions,
        });
      }
      setGraphViewMode(mode);
    },
    [capture, graphViewMode, setGraphViewMode, analyticsDimensions],
  );
  // The query lives in the search context, not the view, so it carries over.
  const handleShowInTree = useCallback(() => {
    capture("trace_detail:view_mode_switch", {
      viewMode: "tree",
      source: "graph_search",
      ...analyticsDimensions,
    });
    setViewParam(null);
  }, [capture, setViewParam, analyticsDimensions]);
  const handleSelectedObservationChange = useCallback(
    (id: string | null) => {
      // Synthetic graph nodes clear selection without opening details.
      if (id === null) {
        setSelectedNodeId(null);
        return;
      }
      selectNode(id);
    },
    [setSelectedNodeId, selectNode],
  );

  return (
    <TraceGraphViewComponent
      selectedObservationId={selectedNodeId}
      defaultObservationId={defaultObservationId}
      onSelectedObservationChange={
        selectionLocked ? undefined : handleSelectedObservationChange
      }
      agentGraphData={agentGraphData}
      viewMode={graphViewMode}
      onViewModeChange={handleViewModeChange}
      onObservationSelect={handleObservationSelect}
      search={
        search
          ? {
              matchedObservationIds: search.matchedIds,
              label: search.label,
              onShowInTree: handleShowInTree,
            }
          : undefined
      }
    />
  );
}

export function TraceGraphView(props: TraceGraphViewProps) {
  if (props.variant === "loading") {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <span className="text-muted-foreground text-sm">Loading graph...</span>
      </div>
    );
  }

  if (props.variant === "too-large") {
    return (
      <div className="flex h-full w-full items-center justify-center p-4 text-center">
        <p role="status" className="text-muted-foreground text-sm">
          This graph is too large to show here
        </p>
      </div>
    );
  }

  if (props.variant === "error") {
    return (
      <div className="flex h-full w-full items-center justify-center p-4">
        <InlineErrorState
          message="Couldn't load the graph"
          onRetry={props.onRetry}
          isRetrying={props.isRetrying}
        />
      </div>
    );
  }

  return <TraceGraphViewReady agentGraphData={props.agentGraphData} />;
}
