import { describe, expect, it } from "vitest";
import {
  getTopicSummaryStatus,
  resolveTopicDisplaySummary,
  resolveTopicRowBadge,
} from "./topic-status-badges";
import { traceTopicRows } from "./trace/trace-topic-rows";

describe("topic status and categorical label badges", () => {
  it("distinguishes model-decided vs Langfuse-system non-complete states and excludes complete/awaiting_map", () => {
    expect(getTopicSummaryStatus("not_applicable")).toMatchObject({
      label: "Not applicable",
      originLabel: "Model decision",
    });
    expect(getTopicSummaryStatus("insufficient_input")).toMatchObject({
      label: "Insufficient input",
      originLabel: "Model decision",
    });
    expect(getTopicSummaryStatus("input_too_large")).toMatchObject({
      label: "Input too large",
      originLabel: "Langfuse system",
    });
    expect(getTopicSummaryStatus("empty_input")).toMatchObject({
      label: "Empty input",
      originLabel: "Langfuse system",
    });
    expect(getTopicSummaryStatus("complete")).toBeNull();
    expect(getTopicSummaryStatus("assigned")).toBeNull();
    expect(getTopicSummaryStatus("outlier")).toBeNull();
    expect(getTopicSummaryStatus("awaiting_map")).toBeNull();
  });

  it("enforces at most one badge per row and keeps unlabeled complete rows badge-free", () => {
    expect(
      resolveTopicRowBadge({ outcome: "assigned", labels: [] }),
    ).toBeNull();
    expect(
      resolveTopicRowBadge({ outcome: "awaiting_map", labels: [] }),
    ).toBeNull();
    expect(
      resolveTopicRowBadge({
        outcome: "awaiting_map",
        labels: ["Negative"],
      }),
    ).toMatchObject({ kind: "category", text: "Negative" });
    expect(
      resolveTopicRowBadge({
        outcome: "not_applicable",
        labels: ["Negative"],
      }),
    ).toMatchObject({ kind: "status", meta: { label: "Not applicable" } });
  });

  it("preserves real non-sentinel prose alongside non-complete states and strips sentinels or leading labels", () => {
    expect(
      resolveTopicDisplaySummary({
        summary: "Negative: user corrected the SQL query.",
        outcome: "assigned",
        labels: ["Negative"],
      }),
    ).toBe("user corrected the SQL query.");
    expect(
      resolveTopicDisplaySummary({
        summary: "Automated job succeeded with no user-facing error.",
        outcome: "not_applicable",
      }),
    ).toBe("Automated job succeeded with no user-facing error.");
    expect(
      resolveTopicDisplaySummary({
        summary: "not_applicable",
        outcome: "not_applicable",
      }),
    ).toBeNull();
    expect(
      resolveTopicDisplaySummary({
        summary: "No applicable summary.",
        outcome: "insufficient_input",
      }),
    ).toBeNull();
  });

  it("maps trace peek rows with concise status tooltips, no awaiting_map badge, and real summary prose", () => {
    const rows = traceTopicRows([
      {
        facetId: "issues",
        name: "Issues",
        runId: null,
        ruleName: null,
        summary: "Automated sync finished cleanly without errors.",
        label: null,
        outcome: "not_applicable",
        topicId: null,
        topicName: null,
        topicIndex: -1,
      },
      {
        facetId: "outcome",
        name: "Outcome",
        runId: null,
        ruleName: null,
        summary: "",
        label: null,
        outcome: "input_too_large",
        topicId: null,
        topicName: null,
        topicIndex: -1,
      },
      {
        facetId: "intent",
        name: "Intent",
        runId: null,
        ruleName: null,
        summary: "Asked how to rotate API keys.",
        label: null,
        outcome: "awaiting_map",
        topicId: null,
        topicName: null,
        topicIndex: -1,
      },
    ]);

    expect(rows[0]).toMatchObject({
      label: "Issues",
      description: "Automated sync finished cleanly without errors.",
      values: [
        {
          text: "Not applicable",
          tooltip: { originLabel: "Model decision" },
        },
      ],
    });
    expect(rows[1]).toMatchObject({
      label: "Outcome",
      description: undefined,
      values: [
        {
          text: "Input too large",
          tooltip: { originLabel: "Langfuse system" },
        },
      ],
    });
    expect(rows[2]).toMatchObject({
      label: "Intent",
      description: "Asked how to rotate API keys.",
      values: [],
    });
  });
});
