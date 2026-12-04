import { describe, expect, it } from "vitest";
import { storyFacet } from "@/.storybook/fixtures/topic-story-traces";
import {
  defaultVisibleTopicLabels,
  facetForVisibleLabels,
  mapForVisibleLabels,
} from "./prepare-topic-display";

describe("categorical label filtering for Topics views", () => {
  const sentimentFacet = storyFacet(
    {
      facetId: "sentiment",
      name: "Sentiment",
      facetVersion: 2,
      clusteringMode: "per_label",
      labelDefinition: {
        description: "Overall emotional tone",
        categories: ["Positive", "Negative", "Neutral", "Mixed"],
        shouldAllowMultipleMatches: false,
        defaultHidden: ["Neutral"],
      },
      labelCounts: [
        { label: "Neutral", count: 50 },
        { label: "Negative", count: 20 },
        { label: "Positive", count: 10 },
      ],
      topics: [
        {
          id: "t-neutral",
          versionId: "v-neutral",
          runId: "run",
          name: "Routine questions",
          description: "",
          labels: ["Neutral"],
          count: 45,
        },
        {
          id: "t-negative",
          versionId: "v-negative",
          runId: "run",
          name: "Duplicate charges",
          description: "",
          labels: ["Negative"],
          count: 18,
        },
        {
          id: "t-positive",
          versionId: "v-positive",
          runId: "run",
          name: "Fast export praise",
          description: "",
          labels: ["Positive"],
          count: 9,
        },
      ],
      map: null,
    },
    [],
  );

  it("initializes visible labels excluding defaultHidden", () => {
    expect(defaultVisibleTopicLabels(sentimentFacet)).toEqual([
      "Positive",
      "Negative",
      "Mixed",
    ]);
  });

  it("filters facet topics and counts to active labels", () => {
    const filtered = facetForVisibleLabels(sentimentFacet, [
      "Negative",
      "Positive",
    ]);
    expect(filtered.topics.map((t) => t.id)).toEqual([
      "t-negative",
      "t-positive",
    ]);
    expect(filtered.counts.assigned).toBe(27);
    expect(filtered.counts.outlier).toBe(3);
    expect(filtered.usableCount).toBe(30);
  });

  it("filters scatter map points by label or topic membership", () => {
    const filteredMap = mapForVisibleLabels(
      {
        status: "ready",
        reason: null,
        missingSummaryCount: 0,
        unpositionedCount: 0,
        points: [
          {
            traceId: "1",
            summary: "Neutral trace",
            labels: ["Neutral"],
            unitStartTime: "2026-10-01T00:00:00.000Z",
            topicId: "t-neutral",
            outcome: "assigned",
            x: 0,
            y: 0,
          },
          {
            traceId: "2",
            summary: "Negative trace",
            labels: ["Negative"],
            unitStartTime: "2026-10-01T00:00:00.000Z",
            topicId: "t-negative",
            outcome: "assigned",
            x: 10,
            y: 10,
          },
          {
            traceId: "3",
            summary: "Negative outlier",
            labels: ["Negative"],
            unitStartTime: "2026-10-01T00:00:00.000Z",
            topicId: null,
            outcome: "outlier",
            x: 12,
            y: 11,
          },
        ],
      },
      ["Negative"],
    );
    expect(filteredMap.points.map((p) => p.traceId)).toEqual(["2", "3"]);
  });
});
