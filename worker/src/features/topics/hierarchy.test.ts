import { describe, expect, it, vi } from "vitest";
import type { TopicDefinition } from "@langfuse/shared/topics";
import type { TopicsModels } from "@langfuse/shared/topics/server";
import { buildTopicHierarchy } from "./hierarchy";

const answers: unknown[] = [];
vi.mock("./llm/models", () => ({
  hierarchyCall: vi.fn(async (_m: unknown, _s: string, input: string) => {
    const next = answers.shift();
    if (next) return { output: next };
    // Naming: one name per group in the input.
    return {
      output: {
        parents: [...input.matchAll(/^Group (\d+):/gm)].map(([, id]) => ({
          id: Number(id),
          name: `Named ${id}`,
          description: "",
        })),
      },
    };
  }),
}));

const leaf = (id: string, angle: number, parentTopicId?: string) =>
  ({
    projectId: "p",
    topicId: id,
    topicVersionId: `${id}-v`,
    createdByRunId: "prev",
    createdAt: "",
    name: `Leaf ${id}`,
    description: "",
    centroid: [Math.cos(angle), Math.sin(angle)],
    radius: 0.1,
    labels: [],
    representativeSummaries: [],
    metadata: {},
    ...(parentTopicId && { parentTopicId }),
  }) as TopicDefinition;
const parent = (id: string, name: string, angle: number) =>
  ({ ...leaf(id, angle), name, type: "parent" }) as TopicDefinition;
// A tight cluster of four leaves under one parent.
const cluster = (prefix: string, angle: number, parentId: string) =>
  [0, 1, 2, 3].map((i) => leaf(`${prefix}${i}`, angle + 0.01 * i, parentId));
const fourClusters = () => [
  ...cluster("a", 0, "P1"),
  ...cluster("b", 1.5, "P2"),
  ...cluster("c", 3, "P3"),
  ...cluster("d", 4.5, "P4"),
];
const fourParents = () =>
  ["P1", "P2", "P3", "P4"].map((id, i) => parent(id, `Parent ${id}`, 1.5 * i));
const build = (input: {
  leaves: TopicDefinition[];
  previousLeaves: TopicDefinition[];
  previousParents: TopicDefinition[];
  rebuild: boolean;
  checkNames?: boolean;
  size?: (leaf: TopicDefinition) => number;
}) =>
  buildTopicHierarchy({
    models: {} as TopicsModels,
    runId: "run",
    createdAt: "",
    size: () => 1,
    checkNames: false,
    ...input,
  });
const parentOf = (topics: TopicDefinition[], id: string) =>
  topics.find((topic) => topic.topicId === id)?.parentTopicId;

describe("buildTopicHierarchy", () => {
  it("keeps the parents on a rebase: a refit leaf takes the parent of the previous leaf it continues", async () => {
    const previousLeaves = fourClusters();
    // The fresh fit gave every leaf a new topic ID at almost the same place.
    const leaves = previousLeaves.map((previous, i) => ({
      ...leaf(
        `new${i}`,
        Math.atan2(previous.centroid[1], previous.centroid[0]) + 0.001,
      ),
      createdByRunId: "run",
    }));
    const { topics, stats } = await build({
      leaves,
      previousLeaves,
      previousParents: fourParents(),
      rebuild: true,
    });
    // No model call: every leaf inherits its parent.
    expect(stats).toMatchObject({ method: "sticky", inherited: 16, calls: 0 });
    expect(leaves.map(({ topicId }) => parentOf(topics, topicId))).toEqual(
      previousLeaves.map((previous) => previous.parentTopicId),
    );

    // When the claim rule rebased the map, one call checks the kept parents' names; IDs and children stay.
    const checked = await build({
      leaves,
      previousLeaves,
      previousParents: fourParents(),
      rebuild: true,
      checkNames: true,
    });
    expect(checked.stats).toMatchObject({
      method: "sticky",
      calls: 1,
      renamed: 4,
    });
    expect(
      checked.topics
        .filter((topic) => topic.type === "parent")
        .map(({ topicId, name }) => [topicId, name]),
    ).toEqual([
      ["P1", "Named 0"],
      ["P2", "Named 1"],
      ["P3", "Named 2"],
      ["P4", "Named 3"],
    ]);
    expect(
      leaves.map(({ topicId }) => parentOf(checked.topics, topicId)),
    ).toEqual(previousLeaves.map((previous) => previous.parentTopicId));
  });

  it("rebuilds when a parent is too broad and keeps the IDs and names of the parents that stay", async () => {
    // P1 holds two clusters (half the map); P2 and P3 one each.
    const previousLeaves = [
      ...cluster("a", 0, "P1"),
      ...cluster("b", 1.5, "P1"),
      ...cluster("c", 3, "P2"),
      ...cluster("d", 4.5, "P3"),
    ];
    const { topics, stats } = await build({
      leaves: previousLeaves,
      previousLeaves,
      previousParents: [
        parent("P1", "Broad", 0.75),
        parent("P2", "Third", 3),
        parent("P3", "Fourth", 4.5),
      ],
      rebuild: false,
    });
    expect(stats).toMatchObject({
      method: "rebuild",
      rebuildReason: "broad_parent",
      kept: 3,
      created: 1,
    });
    const parents = topics.filter((topic) => topic.type === "parent");
    expect(parents.map((p) => p.name).sort()).toEqual(
      expect.arrayContaining(["Third", "Fourth"]),
    );
    expect([parentOf(topics, "c0"), parentOf(topics, "d0")]).toEqual([
      "P2",
      "P3",
    ]);
    // One half of the broad parent keeps its ID; the other half gets a new parent.
    const halves = [parentOf(topics, "a0"), parentOf(topics, "b0")];
    expect(halves).toContain("P1");
    expect(halves[0]).not.toBe(halves[1]);
  });

  it("keeps the parents when a single leaf makes its parent too broad, since a regroup cannot split a leaf", async () => {
    const previousLeaves = fourClusters();
    // a0 holds 10 of 25 summaries (40%), so P1 holds 52%.
    const { topics, stats } = await build({
      leaves: previousLeaves,
      previousLeaves,
      previousParents: fourParents(),
      rebuild: false,
      size: (leaf) => (leaf.topicId === "a0" ? 10 : 1),
    });
    expect(stats).toMatchObject({ method: "placement", calls: 0 });
    expect(stats?.rebuildReason).toBeUndefined();
    expect(topics).toEqual([...previousLeaves, ...fourParents()]);
  });

  it("creates a parent between rebases only for at least 3 new leaves, else uses the model's closest parent", async () => {
    const previousLeaves = fourClusters();
    // n1 and n2 sit by P3 but the model finds P4 closest; m1's closest answer names no parent.
    const fresh = [leaf("n1", 3.05), leaf("n2", 3.06), leaf("m1", 0.02)];
    answers.push(
      {
        assign: [
          { id: 0, parent: "new", closest: 3 },
          { id: 1, parent: "new", closest: 3 },
          { id: 2, parent: "new", closest: 9 },
        ],
      },
      {
        parents: [
          { name: "Pair", description: "", topics: [0, 1] },
          { name: "Single", description: "", topics: [2] },
        ],
      },
    );
    const { topics, stats } = await build({
      leaves: [...previousLeaves, ...fresh],
      previousLeaves,
      previousParents: fourParents(),
      rebuild: false,
    });
    expect(stats).toMatchObject({
      method: "placement",
      created: 0,
      orphans: 3,
      closest: 2,
      nearest: 1,
    });
    expect(["n1", "n2", "m1"].map((id) => parentOf(topics, id))).toEqual([
      "P4",
      "P4",
      "P1",
    ]);
  });
});
