import { describe, expect, it } from "vitest";
import type { TopicRun, TopicSummary } from "@langfuse/shared/topics";
import { topicAssignmentRows } from "./assignments";
import { buildTopicSummaryRequest } from "./llm/models";
import { topicSummaryOutputError } from "./summaryResult";
import { topicEmbeddingInput } from "./summarizeAssembledTrace";

describe("categorical label summarization and embedding helpers", () => {
  it("adds a scalar label enum only for facets with categorical outputDefinition", () => {
    const request = buildTopicSummaryRequest(
      [
        {
          key: "intent_1",
          builtIn: true,
          facet: {
            facetId: "intent",
            name: "Intent",
            description: "Goal",
            prompt: "Summarize intent.",
            version: 1,
            outputDefinition: null,
          },
        },
        {
          key: "sentiment_2",
          builtIn: true,
          facet: {
            facetId: "sentiment",
            name: "Sentiment",
            description: "Tone",
            prompt: "Summarize sentiment.",
            version: 2,
            outputDefinition: {
              labels: {
                description: "Overall emotional tone.",
                categories: ["Positive", "Negative", "Neutral"],
                shouldAllowMultipleMatches: false,
                defaultHidden: ["Neutral"],
              },
              clusteringMode: "per_label",
              embedWithLabel: true,
            },
          },
        },
      ],
      "User: I got charged twice!",
      {
        maxOutputTokens: 256,
      } as Parameters<typeof buildTopicSummaryRequest>[2],
    );

    const parsed = request.schema.safeParse({
      intent_1: {
        notes: "User asked about double charge.",
        status: "applicable",
        summary: "User reported double billing.",
      },
      sentiment_2: {
        notes: "Exclamation mark and frustration.",
        status: "applicable",
        summary: "User is frustrated about duplicate billing.",
        label: "Negative",
      },
    });
    expect(parsed.success).toBe(true);

    const invalidLabel = request.schema.safeParse({
      intent_1: {
        notes: "User asked about double charge.",
        status: "applicable",
        summary: "User reported double billing.",
      },
      sentiment_2: {
        notes: "Frustrated.",
        status: "applicable",
        summary: "User is frustrated.",
        label: "Furious",
      },
    });
    expect(invalidLabel.success).toBe(false);

    const allPromptText = request.system.map((part) => part.text).join("\n");
    expect(allPromptText).toContain("Positive, Negative, Neutral");
  });

  it("validates label presence and membership in topicSummaryOutputError", () => {
    expect(
      topicSummaryOutputError(
        { status: "applicable", summary: "Frustrated with charge." },
        ["Positive", "Negative"],
      ),
    ).toContain("category label");

    expect(
      topicSummaryOutputError(
        {
          status: "applicable",
          summary: "Frustrated with charge.",
          label: "Unknown",
        },
        ["Positive", "Negative"],
      ),
    ).toContain("category label");

    expect(
      topicSummaryOutputError(
        {
          status: "applicable",
          summary: "Frustrated with charge.",
          label: "Negative",
        },
        ["Positive", "Negative"],
      ),
    ).toBeUndefined();
  });

  it("prefixes embedding input with label when embedWithLabel or global mode is active", () => {
    expect(
      topicEmbeddingInput("User angry about billing.", ["Negative"], {
        labels: {
          categories: ["Positive", "Negative"],
          shouldAllowMultipleMatches: false,
          defaultHidden: [],
        },
        clusteringMode: "per_label",
        embedWithLabel: true,
      }),
    ).toBe("Negative: User angry about billing.");

    expect(
      topicEmbeddingInput("User angry about billing.", ["Negative"], {
        labels: {
          categories: ["Positive", "Negative"],
          shouldAllowMultipleMatches: false,
          defaultHidden: [],
        },
        clusteringMode: "per_label",
        embedWithLabel: false,
      }),
    ).toBe("User angry about billing.");

    expect(
      topicEmbeddingInput("User angry about billing.", ["Negative"], {
        labels: {
          categories: ["Positive", "Negative"],
          shouldAllowMultipleMatches: false,
          defaultHidden: [],
        },
        clusteringMode: "global",
      }),
    ).toBe("Negative: User angry about billing.");
  });

  it("scopes online classification to matching category prototypes in per_label mode", () => {
    const baseSummary: TopicSummary = {
      projectId: "proj",
      facetId: "sentiment",
      facetVersion: 2,
      traceId: "trace-1",
      sessionId: null,
      environment: "default",
      traceName: "chat",
      unitStartTime: "2026-10-01T00:00:00.000Z",
      triggerType: "rule",
      ruleIds: ["rule-1"],
      executionId: null,
      state: "complete",
      summary: "User is frustrated about billing.",
      labels: ["Negative"],
      embedding: [1, 0],
      transcriptId: "trace-1",
      transcriptVersion: "1",
      transcriptBytes: 100,
      summaryModel: "model",
      embeddingModel: "embed",
      providedUsageDetails: {},
      usageDetails: {},
      providedCostDetails: {},
      costDetails: {},
      createdAt: "2026-10-01T00:00:00.000Z",
      metadata: {},
    };
    const run: TopicRun = {
      id: "run-1",
      projectId: "proj",
      facetId: "sentiment",
      facetVersion: 2,
      ruleId: "rule-1",
      status: "completed",
      createdAt: "2026-10-01T00:00:00.000Z",
      startedAt: "2026-10-01T00:00:00.000Z",
      finishedAt: "2026-10-01T00:00:00.000Z",
      error: null,
      config: {
        embeddingModel: "embed",
        dimensions: 2,
        clusteringMode: "per_label",
      },
      topics: [
        {
          topicVersionId: "v-pos",
          projectId: "proj",
          topicId: "t-pos",
          createdByRunId: "run-1",
          createdAt: "2026-10-01T00:00:00.000Z",
          labels: ["Positive"],
          name: "Positive billing praise",
          description: "",
          centroid: [1, 0],
          radius: 0.5,
          representativeSummaries: [],
          metadata: {},
        },
        {
          topicVersionId: "v-neg",
          projectId: "proj",
          topicId: "t-neg",
          createdByRunId: "run-1",
          createdAt: "2026-10-01T00:00:00.000Z",
          labels: ["Negative"],
          name: "Negative billing complaint",
          description: "",
          centroid: [0.95, 0.3122],
          radius: 0.5,
          representativeSummaries: [],
          metadata: {},
        },
      ],
    };

    const [assigned] = topicAssignmentRows({
      projectId: "proj",
      facet: { facetId: "sentiment", version: 2 },
      embeddingConfig: { embeddingModel: "embed", embeddingDimensions: 2 },
      summaries: [baseSummary],
      run,
      ruleId: "rule-1",
      origin: "online",
      createdAt: "2026-10-01T00:01:00.000Z",
    });
    expect(assigned?.topicId).toBe("t-neg");

    const [unmatchedLabel] = topicAssignmentRows({
      projectId: "proj",
      facet: { facetId: "sentiment", version: 2 },
      embeddingConfig: { embeddingModel: "embed", embeddingDimensions: 2 },
      summaries: [{ ...baseSummary, traceId: "trace-2", labels: ["Mixed"] }],
      run,
      ruleId: "rule-1",
      origin: "online",
      createdAt: "2026-10-01T00:01:00.000Z",
    });
    expect(unmatchedLabel?.topicId).toBeNull();
  });
});
