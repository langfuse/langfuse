import { topicFanOut } from "./topicFlows";
import { SAMPLE_TOPIC_FLOWS } from "./__tests__/topicFlows.fixtures";

describe("topicFanOut", () => {
  it("drops unassigned bars and their bands, and keeps shares of every trace", () => {
    const all = topicFanOut(SAMPLE_TOPIC_FLOWS, true);
    const assigned = topicFanOut(SAMPLE_TOPIC_FLOWS, false);

    expect(all.whole).toBe(4820);
    expect(assigned.whole).toBe(4820);
    expect(assigned.nodes).toHaveLength(all.nodes.length - 4);
    // Column totals stay at every trace, so shares do not grow when unassigned is hidden.
    expect(assigned.nodes.every((node) => node.columnCount === 4820)).toBe(
      true,
    );
    expect(
      assigned.links.some(
        (link) =>
          link.source.endsWith(":unassigned") ||
          link.target.endsWith(":unassigned"),
      ),
    ).toBe(false);
    // Ranked per column, so each facet starts on the first hue again.
    expect(assigned.slots.get("intent:billing")).toBe(0);
    expect(assigned.slots.get("sentiment:neutral")).toBe(0);
    expect(assigned.slots.has("intent:other")).toBe(false);
  });

  it("draws Other no taller than the largest topic and keeps its true count", () => {
    const { nodes } = topicFanOut(
      {
        columns: [
          {
            facetId: "intent",
            name: "Intent",
            nodes: [
              {
                key: "billing",
                name: "Billing",
                kind: "topic",
                topicIds: ["billing"],
                count: 100,
              },
              {
                key: "other",
                name: "Other",
                kind: "other",
                topicIds: ["a", "b"],
                count: 900,
              },
            ],
          },
        ],
        links: [],
      },
      true,
    );

    expect(nodes.map((node) => node.value)).toEqual([100, 900]);
    expect(nodes.map((node) => node.drawnValue)).toEqual([500, 500]);
  });

  it("keeps the bar of a facet with only unassigned traces, so its neighbours stay joined", () => {
    const { nodes, links } = topicFanOut(
      {
        columns: [
          {
            facetId: "intent",
            name: "Intent",
            nodes: [
              {
                key: "billing",
                name: "Billing",
                kind: "topic",
                topicIds: ["billing"],
                count: 100,
              },
            ],
          },
          {
            facetId: "issues",
            name: "Issues",
            nodes: [
              {
                key: "unassigned",
                name: "Unassigned",
                kind: "unassigned",
                topicIds: [],
                count: 100,
              },
            ],
          },
        ],
        links: [
          {
            sourceFacetId: "intent",
            sourceKey: "billing",
            targetFacetId: "issues",
            targetKey: "unassigned",
            count: 100,
          },
        ],
      },
      false,
    );

    expect(nodes.map((node) => node.column)).toEqual([0, 1]);
    expect(links).toHaveLength(1);
  });
});
