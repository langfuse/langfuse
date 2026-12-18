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
});
