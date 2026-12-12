import { fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";

import { type AgentGraphDataResponse, type GraphCanvasData } from "../types";
import { TraceGraphView } from "./TraceGraphView";

const renderer = vi.hoisted(() => ({ drawsNodes: true }));

// Stands in for the layout worker: settles at once, drawing the graph or not.
vi.mock("./ElkGraphRenderer", () => ({
  ElkGraphRenderer: ({
    graph,
    onLayoutSettled,
  }: {
    graph: GraphCanvasData;
    onLayoutSettled?: (graph: GraphCanvasData, drawsNodes: boolean) => void;
  }) => {
    useEffect(() => {
      onLayoutSettled?.(graph, renderer.drawsNodes);
    }, [graph, onLayoutSettled]);
    return null;
  },
}));

// The trace root is a search result in the Tree but never a graph node; the one
// node drawn is its child "main".
const agentGraphData: AgentGraphDataResponse[] = [
  {
    id: "obs-main",
    node: "main",
    step: 1,
    parentObservationId: "t-root",
    name: "main",
    startTime: "2026-01-01T00:00:00.000Z",
    endTime: "2026-01-01T00:00:01.000Z",
    observationType: "SPAN",
  },
];

function renderGraph({
  matchedObservationId,
  viewMode = "aggregated",
}: {
  matchedObservationId: string;
  viewMode?: "aggregated" | "expanded";
}) {
  const onShowInTree = vi.fn();
  render(
    <TraceGraphView
      agentGraphData={agentGraphData}
      selectedObservationId={null}
      defaultObservationId={null}
      viewMode={viewMode}
      search={{
        matchedObservationIds: new Set([matchedObservationId]),
        label: "1 match",
        onShowInTree,
      }}
    />,
  );
  return onShowInTree;
}

const showInTree = () => screen.queryByRole("button", { name: "Show in tree" });

describe("TraceGraphView search readout", () => {
  beforeEach(() => {
    renderer.drawsNodes = true;
  });

  it.each(["aggregated", "expanded"] as const)(
    "offers the tree when no match has a node (%s)",
    (viewMode) => {
      const onShowInTree = renderGraph({
        matchedObservationId: "t-root",
        viewMode,
      });

      expect(screen.getByTestId("graph-search-count")).toHaveTextContent(
        "1 match",
      );
      fireEvent.click(screen.getByRole("button", { name: "Show in tree" }));
      expect(onShowInTree).toHaveBeenCalledOnce();
    },
  );

  it("offers the tree when the layout settles without drawing the matched node", () => {
    renderer.drawsNodes = false;
    renderGraph({ matchedObservationId: "obs-main" });
    expect(showInTree()).toBeInTheDocument();
  });

  it("does not offer the tree when a drawn node matches", () => {
    renderGraph({ matchedObservationId: "obs-main" });
    expect(showInTree()).not.toBeInTheDocument();
  });
});
