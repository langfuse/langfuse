import { fireEvent, render, screen } from "@testing-library/react";

import { type AgentGraphDataResponse } from "../types";
import { TraceGraphView } from "./TraceGraphView";

vi.mock("./ElkGraphRenderer", () => ({ ElkGraphRenderer: () => null }));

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

describe("TraceGraphView search readout", () => {
  it.each(["aggregated", "expanded"] as const)(
    "offers the tree when no match has a node (%s)",
    (viewMode) => {
      const onShowInTree = vi.fn();
      render(
        <TraceGraphView
          agentGraphData={agentGraphData}
          selectedObservationId={null}
          defaultObservationId={null}
          viewMode={viewMode}
          search={{
            matchedObservationIds: new Set(["t-root"]),
            label: "1 match",
            onShowInTree,
          }}
        />,
      );

      expect(screen.getByTestId("graph-search-count")).toHaveTextContent(
        "1 match",
      );
      fireEvent.click(screen.getByRole("button", { name: "Show in tree" }));
      expect(onShowInTree).toHaveBeenCalledOnce();
    },
  );
});
