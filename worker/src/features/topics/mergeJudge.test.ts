import { describe, expect, it, vi } from "vitest";
import type { TopicDefinition, TopicSummary } from "@langfuse/shared/topics";
import type { TopicsModels } from "@langfuse/shared/topics/server";
import { completeLinkageGroups, mergeDuplicateLeaves } from "./mergeJudge";

describe("completeLinkageGroups", () => {
  it("merges only groups whose every pair is approved, never a chain", () => {
    const groups = completeLinkageGroups([
      { a: "A", b: "B", score: 5 },
      { a: "B", b: "C", score: 4 }, // A~C not approved: C stays out
      { a: "D", b: "E", score: 4 },
      { a: "E", b: "F", score: 4 },
      { a: "D", b: "F", score: 5 },
    ]);
    expect(groups.map((group) => [...group].sort())).toEqual(
      expect.arrayContaining([
        ["A", "B"],
        ["D", "E", "F"],
      ]),
    );
    expect(groups).toHaveLength(2);
  });
});

vi.mock("./llm/models", () => ({
  // Approves every pair it is asked about.
  mergeJudgeCall: vi.fn(async (_m: unknown, _s: string, input: string) => ({
    output: {
      pairs: [...input.matchAll(/^(P\d+):/gm)].map(([, id]) => ({
        id,
        difference: "",
        mergedName: `Merged ${id}`,
        mergedDescription: "One topic.",
        score: 5,
      })),
    },
    usageDetails: { naming_input: 100, naming_output: 20, total: 120 },
  })),
}));

const leaf = (id: string, x: number, labels: string[] = [], merge?: object) =>
  ({
    topicId: id,
    topicVersionId: id,
    createdByRunId: "prev",
    name: `Leaf ${id}`,
    description: "",
    centroid: [x, 1],
    radius: 0.1,
    labels,
    representativeSummaries: [],
    metadata: merge ? { merge } : {},
  }) as unknown as TopicDefinition;
const members = (ids: string[]) =>
  new Map(
    ids.map((id, i) => [
      id,
      [0, 1, 2].map(
        (j) => ({ summary: `${id} ${j}`, embedding: [i, 1] }) as TopicSummary,
      ),
    ]),
  );
const run = (topics: TopicDefinition[], perLabel: boolean) =>
  mergeDuplicateLeaves({
    models: {} as TopicsModels,
    runId: "run",
    createdAt: "2026-12-15T00:00:00.000Z",
    topics,
    perLabel,
    members: members(topics.map((topic) => topic.topicId)),
    otherNames: [],
    previousVerdicts: {},
  });

describe("mergeDuplicateLeaves", () => {
  it("never merges a leaf merged on an earlier refit again", async () => {
    const head = leaf("H", 0, [], { from: ["old"], names: [], score: 5 });
    const result = await run([head, leaf("X", 0.01), leaf("Y", 0.02)], false);
    expect(result.topics.find((t) => t.topicId === "H")).toBe(head);
    expect(result.topics).toHaveLength(2);
    expect(result.stats).toMatchObject({
      absorbed: 1,
      usageDetails: { naming_input: 100, naming_output: 20, total: 120 },
    });
  });

  it("keeps the naming cost of leaves absorbed in the run that named them, and the judge's cost in the stats", async () => {
    const named = (id: string, x: number) => ({
      ...leaf(id, x),
      createdByRunId: "run",
      costDetails: { total: 0.1 },
    });
    const head = leaf("H", 0, [], { from: ["old"], names: [], score: 5 });
    const result = await run([head, named("X", 0.01), named("Y", 0.02)], false);
    expect(result.stats).toMatchObject({ absorbed: 1 });
    expect(result.topics.map((topic) => topic.costDetails)).toEqual([
      undefined,
      { total: 0.2 },
    ]);
  });

  it("never merges a category down to a single leaf", async () => {
    const result = await run(
      [leaf("A1", 0, ["A"]), leaf("A2", 0.01, ["A"])],
      true,
    );
    expect(result.topics).toHaveLength(2);
    expect(result.stats).toMatchObject({ absorbed: 0, held: 1 });
  });
});
