import { describe, expect, it } from "vitest";
import { facetLabelColors, topicSummary } from "./topic-status-badges";
import { traceTopicRows } from "./trace/trace-topic-rows";

describe("topic summaries", () => {
  it("shows a status instead of a label without hiding real prose", () => {
    const summary = "Automated sync finished cleanly.";
    expect(
      topicSummary({
        outcome: "not_applicable",
        labels: ["Negative"],
        summary,
      }),
    ).toMatchObject({
      badge: { text: "Not applicable", description: expect.any(String) },
      summary,
    });
  });

  it("hides placeholder prose only for non-complete summaries", () => {
    const summary = "No applicable summary.";
    expect(
      topicSummary({ outcome: "insufficient_input", summary }).summary,
    ).toBeUndefined();
    expect(
      topicSummary({ outcome: "empty_input", summary: "Empty input" }).summary,
    ).toBeUndefined();
    for (const outcome of ["assigned", "complete", "awaiting_map", "outlier"]) {
      expect(topicSummary({ outcome, summary })).toEqual({ summary });
    }
  });

  it("keeps the label and group color but removes the repeated prefix", () => {
    const labels = ["Negative"];
    const summary = "Negative: User corrected the SQL query.";
    const colors = new Map([["Negative", "teal"]] as const);
    for (const outcome of ["assigned", "awaiting_map"]) {
      expect(topicSummary({ outcome, labels, summary }, colors)).toEqual({
        badge: { text: "Negative", color: "teal" },
        summary: "User corrected the SQL query.",
      });
    }
  });

  it("keeps trace peek status explanations separate from the facet summary", () => {
    const facet = {
      name: "Intent",
      runId: null,
      ruleName: null,
      label: null,
      labelColor: null,
      topicId: null,
      topicName: null,
      topicIndex: -1,
    };
    const summary = "Asked how to rotate API keys.";
    const rows = traceTopicRows([
      { ...facet, facetId: "issues", outcome: "not_applicable", summary },
      { ...facet, facetId: "outcome", outcome: "input_too_large", summary: "" },
      { ...facet, facetId: "intent", outcome: "awaiting_map", summary },
    ]);
    expect(rows).toMatchObject([
      {
        description: summary,
        values: [{ text: "Not applicable", description: expect.any(String) }],
      },
      {
        description: undefined,
        values: [{ text: "Input too large", description: expect.any(String) }],
      },
      { description: summary, values: [] },
    ]);
  });

  it("colors a label badge with the picked color where the map has no group for the label", () => {
    // A map with parent topics, or a label without topics, has no label group.
    const colors = facetLabelColors({ labelColors: { Negative: "pink" } }, []);
    expect(
      topicSummary(
        { outcome: "assigned", labels: ["Negative"], summary: "" },
        colors,
      ).badge,
    ).toEqual({ text: "Negative", color: "pink" });

    const unmapped = {
      facetId: "sentiment",
      name: "Sentiment",
      runId: null,
      ruleName: null,
      summary: "",
      label: "Negative",
      labelColor: "pink" as const,
      outcome: "awaiting_map",
      topicId: null,
      topicName: null,
      topicIndex: -1,
    };
    expect(traceTopicRows([unmapped])[0].values).toEqual([
      { text: "Negative", color: "pink" },
    ]);
    // An assigned topic of that label takes the label's color, not its rank's.
    const assigned = {
      ...unmapped,
      outcome: "assigned",
      topicId: "t1",
      topicName: "Slow refunds",
      topicIndex: 1,
    };
    expect(traceTopicRows([assigned])[0].values).toMatchObject([
      { text: "Negative: Slow refunds", color: "pink" },
    ]);
  });
});
