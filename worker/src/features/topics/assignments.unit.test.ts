import { describe, expect, it } from "vitest";
import type {
  TopicEmbeddingConfig,
  TopicRun,
  TopicSummary,
} from "@langfuse/shared/topics";
import { topicAssignmentRows } from "./assignments";

const topic = (id: string, type?: "parent") => ({
  topicId: id,
  topicVersionId: `${id}-v1`,
  centroid: [1, 0],
  radius: 0.8,
  ...(type && { type }),
});

describe("topicAssignmentRows", () => {
  it("never assigns a trace to a parent topic, even when it is the nearest", () => {
    const run = {
      id: "run",
      projectId: "project",
      facetId: "facet",
      facetVersion: 1,
      config: { embeddingModel: "model" },
      // Same centroid: the parent would win the tie on its smaller ID.
      topics: [topic("a-parent", "parent"), topic("b-leaf")],
    } as unknown as TopicRun;
    const [row] = topicAssignmentRows({
      projectId: "project",
      facet: { facetId: "facet", version: 1 },
      embeddingConfig: {
        embeddingModel: "model",
        embeddingDimensions: 2,
      } as TopicEmbeddingConfig,
      summaries: [
        { traceId: "trace", embedding: [1, 0] } as unknown as TopicSummary,
      ],
      run,
      ruleId: "rule",
      origin: "online",
      createdAt: "2026-12-10T00:00:00.000Z",
    });
    expect(row.topicId).toBe("b-leaf");
  });
});
