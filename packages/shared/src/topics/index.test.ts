import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOPIC_FACETS,
  primaryTopicLabel,
  stripLeadingTopicLabel,
  topicFacetOutputDefinitionSchema,
} from "./index";

describe("topicFacetOutputDefinitionSchema", () => {
  it("validates built-in Sentiment and Outcome definitions", () => {
    const sentiment = DEFAULT_TOPIC_FACETS.find((f) => f.name === "Sentiment");
    const outcome = DEFAULT_TOPIC_FACETS.find((f) => f.name === "Outcome");
    expect(
      topicFacetOutputDefinitionSchema.parse(sentiment?.outputDefinition),
    ).toMatchObject({
      clusteringMode: "per_label",
      embedWithLabel: true,
      labels: {
        categories: ["Negative", "Positive", "Mixed", "Neutral"],
        defaultHidden: ["Neutral"],
        shouldAllowMultipleMatches: false,
      },
    });
    expect(
      topicFacetOutputDefinitionSchema.parse(outcome?.outputDefinition),
    ).toMatchObject({
      clusteringMode: "per_label",
      embedWithLabel: true,
      labels: {
        categories: [
          "Not supported",
          "Partial",
          "Needs input",
          "Unconfirmed",
          "Completed",
          "Not completed",
        ],
        defaultHidden: ["Completed"],
        shouldAllowMultipleMatches: false,
      },
    });
  });

  it("rejects duplicate categories, unknown defaultHidden values, and multi-label", () => {
    expect(
      topicFacetOutputDefinitionSchema.safeParse({
        labels: {
          categories: ["Positive", "positive"],
          shouldAllowMultipleMatches: false,
          defaultHidden: [],
        },
        clusteringMode: "per_label",
      }).success,
    ).toBe(false);

    expect(
      topicFacetOutputDefinitionSchema.safeParse({
        labels: {
          categories: ["Positive", "Negative"],
          shouldAllowMultipleMatches: false,
          defaultHidden: ["Neutral"],
        },
        clusteringMode: "per_label",
      }).success,
    ).toBe(false);

    expect(
      topicFacetOutputDefinitionSchema.safeParse({
        labels: {
          categories: ["Positive", "Negative"],
          shouldAllowMultipleMatches: true,
          defaultHidden: [],
        },
        clusteringMode: "global",
      }).success,
    ).toBe(false);

    expect(
      topicFacetOutputDefinitionSchema.safeParse({
        labels: {
          categories: ["OnlyOne"],
          shouldAllowMultipleMatches: false,
          defaultHidden: [],
        },
        clusteringMode: "per_label",
      }).success,
    ).toBe(false);
  });
});

describe("topic label display helpers", () => {
  it("extracts primary label and strips matching leading prefix only", () => {
    expect(primaryTopicLabel(["Negative"])).toBe("Negative");
    expect(primaryTopicLabel([])).toBeNull();
    expect(
      stripLeadingTopicLabel(
        "Negative: user frustrated by duplicate charge.",
        ["Negative"],
      ),
    ).toBe("user frustrated by duplicate charge.");
    expect(
      stripLeadingTopicLabel(
        "negative: user frustrated by duplicate charge.",
        ["Negative"],
      ),
    ).toBe("user frustrated by duplicate charge.");
    expect(
      stripLeadingTopicLabel(
        "Billing error: duplicate charge on renewal.",
        ["Negative"],
      ),
    ).toBe("Billing error: duplicate charge on renewal.");
  });
});
