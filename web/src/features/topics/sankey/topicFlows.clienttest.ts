import { topicFanOut, type TopicFlows } from "./topicFlows";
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

  it("draws every bar in proportion to its count, across colours and columns", () => {
    const flows: TopicFlows = {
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
              count: 8,
            },
            {
              key: "other",
              name: "Other",
              kind: "other",
              topicIds: ["a", "b"],
              count: 732,
            },
            {
              key: "unassigned",
              name: "Unassigned",
              kind: "unassigned",
              topicIds: [],
              count: 389,
            },
          ],
        },
        {
          facetId: "sentiment",
          name: "Sentiment",
          nodes: [
            {
              key: "neutral",
              name: "Neutral",
              kind: "group",
              topicIds: ["neutral"],
              count: 325,
            },
          ],
        },
        {
          facetId: "outcome",
          name: "Outcome",
          nodes: [
            {
              key: "followup",
              name: "Needs follow-up",
              kind: "topic",
              topicIds: ["followup"],
              count: 162,
            },
            {
              key: "unassigned",
              name: "Unassigned",
              kind: "unassigned",
              topicIds: [],
              count: 905,
            },
          ],
        },
      ],
      links: [],
    };
    const shown = topicFanOut(flows, true);
    const hidden = topicFanOut(flows, false);
    const expectCount = (
      chart: ReturnType<typeof topicFanOut>,
      id: string,
      count: number,
    ) => {
      const node = chart.nodes.find((item) => item.id === id)!;
      expect(node.value).toBe(count);
      expect(node.drawnValue ?? node.value).toBe(count);
    };

    expectCount(shown, "intent:billing", 8);
    expectCount(shown, "intent:other", 732);
    expectCount(shown, "intent:unassigned", 389);
    expectCount(shown, "sentiment:neutral", 325);
    expectCount(shown, "outcome:followup", 162);
    expectCount(shown, "outcome:unassigned", 905);
    // Hiding unassigned leaves the remaining bars at their counts.
    expectCount(hidden, "intent:billing", 8);
    expectCount(hidden, "intent:other", 732);
    expectCount(hidden, "outcome:followup", 162);
    expect(hidden.nodes.some((node) => node.id.endsWith(":unassigned"))).toBe(
      false,
    );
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
