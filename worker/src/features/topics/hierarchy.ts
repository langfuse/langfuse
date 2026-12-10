// PoC (LANGFUSE_TOPICS_HIERARCHY): parent topics above the leaf topics of a global map.
// First map: Ward agglomeration of the leaves' centroids into groups, named by the clustering model.
// Later refits: carried leaves keep their parent; the model places new leaves under an existing
// parent or proposes new parents for them. Parents without children are retired.
import { z } from "zod";
import type { TopicDefinition } from "@langfuse/shared/topics";
import type { TopicsModels } from "@langfuse/shared/topics/server";
import { normalizeVector, topicHash } from "./classifier";
import { hierarchyCall } from "./llm/models";

/** Fewer leaves than this get no parents. */
const MIN_LEAVES = 6;

type Built = { topics: TopicDefinition[]; method: string | null };

/**
 * Returns the run's leaves, each with its parent, followed by the parents (kind "parent").
 * A carried leaf whose parent is set or changed here gets a new version of the same topic.
 */
export async function buildTopicHierarchy(input: {
  models: TopicsModels;
  runId: string;
  createdAt: string;
  leaves: TopicDefinition[];
  previousParents: TopicDefinition[];
  /** Summaries per leaf in this run's cohort, to weight groups. */
  sizes: Map<string, number>;
}): Promise<Built> {
  const { leaves, runId, createdAt } = input;
  if (leaves.length < MIN_LEAVES) return { topics: leaves, method: null };
  const size = (leaf: TopicDefinition) =>
    input.sizes.get(leaf.topicVersionId) ?? 1;
  const known = new Map(
    input.previousParents.map((parent) => [parent.topicId, parent]),
  );
  const parentOf = new Map<string, string>();
  const created: TopicDefinition[] = [];
  const costs: Record<string, number> = {};
  const onCost = (cost: Record<string, number>) => {
    for (const [key, value] of Object.entries(cost))
      costs[key] = (costs[key] ?? 0) + value;
  };
  const newParent = (
    key: string,
    name: string,
    description: string,
    children: TopicDefinition[],
    method: string,
  ) => {
    const id = topicHash([runId, "parent", key]).slice(0, 48);
    const parent: TopicDefinition = {
      projectId: leaves[0].projectId,
      topicVersionId: id,
      topicId: id,
      createdByRunId: runId,
      createdAt,
      labels: [],
      name,
      description,
      centroid: weightedCentroid(children, size),
      radius: 0,
      representativeSummaries: [],
      metadata: { hierarchy: { method } },
      kind: "parent",
    };
    created.push(parent);
    for (const child of children) parentOf.set(child.topicVersionId, id);
    return parent;
  };

  let method: string;
  const fresh = leaves.filter(
    (leaf) => !leaf.parentTopicId || !known.has(leaf.parentTopicId),
  );
  for (const leaf of leaves)
    if (leaf.parentTopicId && known.has(leaf.parentTopicId))
      parentOf.set(leaf.topicVersionId, leaf.parentTopicId);

  if (known.size === 0) {
    method = "ward";
    const k = Math.min(15, Math.max(2, Math.round(leaves.length / 8)));
    const labels = ward(
      leaves.map((leaf) => normalizeVector(leaf.centroid)),
      leaves.map(size),
      k,
    );
    const groups = [...new Set(labels)].sort((a, b) => a - b);
    const members = (group: number) =>
      leaves.filter((_, index) => labels[index] === group);
    const names = await nameGroups(
      input.models,
      groups.map((group) => members(group).sort((a, b) => size(b) - size(a))),
      onCost,
    );
    groups.forEach((group, index) =>
      newParent(
        String(group),
        names[index].name,
        names[index].description,
        members(group),
        method,
      ),
    );
  } else {
    method = "placement";
    const parents = [...known.values()];
    const placed = await placeLeaves(input.models, parents, fresh, onCost);
    const orphans = fresh.filter((leaf) => !placed.has(leaf.topicVersionId));
    for (const [leaf, parent] of placed) parentOf.set(leaf, parent);
    if (orphans.length > 0) {
      const groups = await groupOrphans(input.models, parents, orphans, onCost);
      groups.forEach((group, index) =>
        newParent(
          `new-${index}`,
          group.name,
          group.description,
          group.children,
          "new_group",
        ),
      );
    }
  }

  // Leaves: a new parent on a carried version needs a new version of the same topic.
  const placedLeaves = leaves.map((leaf) => {
    const parentId = parentOf.get(leaf.topicVersionId);
    if (!parentId || leaf.parentTopicId === parentId) return leaf;
    if (leaf.createdByRunId === runId)
      return { ...leaf, parentTopicId: parentId };
    const id = topicHash([
      runId,
      leaf.topicVersionId,
      "parent",
      parentId,
    ]).slice(0, 48);
    return {
      ...leaf,
      topicVersionId: id,
      createdByRunId: runId,
      createdAt,
      costDetails: undefined,
      parentTopicId: parentId,
    };
  });
  // Parents: carried ones stay as they are while they have children; the first new parent carries the calls' cost.
  const used = new Set(placedLeaves.map((leaf) => leaf.parentTopicId));
  const parents = [
    ...[...known.values()].filter((parent) => used.has(parent.topicId)),
    ...created.filter((parent) => used.has(parent.topicId)),
  ];
  const firstNew = parents.find((parent) => parent.createdByRunId === runId);
  if (firstNew && Object.keys(costs).length > 0) firstNew.costDetails = costs;
  return { topics: [...placedLeaves, ...parents], method };
}

/** Ward agglomeration of unit centroids weighted by size, down to k groups. */
function ward(centroids: number[][], sizes: number[], k: number): number[] {
  let groups = centroids.map((centroid, index) => ({
    sum: centroid.map((value) => value * sizes[index]),
    n: sizes[index],
    members: [index],
  }));
  const mean = (group: { sum: number[]; n: number }) =>
    group.sum.map((value) => value / group.n);
  while (groups.length > k) {
    let best = [0, 1];
    let cost = Infinity;
    for (let a = 0; a < groups.length; a++) {
      const left = mean(groups[a]);
      for (let b = a + 1; b < groups.length; b++) {
        const right = mean(groups[b]);
        const distance = left.reduce(
          (sum, value, index) => sum + (value - right[index]) ** 2,
          0,
        );
        const merge =
          ((groups[a].n * groups[b].n) / (groups[a].n + groups[b].n)) *
          distance;
        if (merge < cost) {
          cost = merge;
          best = [a, b];
        }
      }
    }
    const [a, b] = best;
    groups[a] = {
      sum: groups[a].sum.map((value, index) => value + groups[b].sum[index]),
      n: groups[a].n + groups[b].n,
      members: [...groups[a].members, ...groups[b].members],
    };
    groups = groups.filter((_, index) => index !== b);
  }
  const labels = new Array<number>(centroids.length).fill(0);
  groups.forEach((group, index) =>
    group.members.forEach((member) => (labels[member] = index)),
  );
  return labels;
}

function weightedCentroid(
  children: TopicDefinition[],
  size: (leaf: TopicDefinition) => number,
) {
  const sum = new Array<number>(children[0].centroid.length).fill(0);
  for (const child of children) {
    const unit = normalizeVector(child.centroid);
    unit.forEach((value, index) => (sum[index] += value * size(child)));
  }
  return normalizeVector(sum);
}

const line = (leaf: TopicDefinition) => `${leaf.name}: ${leaf.description}`;

/** Names each group from its largest leaves; a failed call falls back to "Group N". */
async function nameGroups(
  models: TopicsModels,
  groups: TopicDefinition[][],
  onCost: (cost: Record<string, number>) => void,
) {
  const block = groups
    .map(
      (leaves, index) =>
        `Group ${index}:\n${leaves
          .slice(0, 12)
          .map((leaf) => `- ${line(leaf)}`)
          .join("\n")}`,
    )
    .join("\n\n");
  const fallback = groups.map((_, index) => ({
    name: `Group ${index + 1}`,
    description: "",
  }));
  try {
    const { output } = await hierarchyCall(
      models,
      "Each group below lists fine-grained topics of traces. Give each group a short parent topic name (at most 6 words) that is specific to its topics and distinct from the other groups, and a one-sentence description that covers its topics.",
      block,
      z.object({
        parents: z.array(
          z.object({
            id: z.number(),
            name: z.string(),
            description: z.string(),
          }),
        ),
      }),
      4000,
      onCost,
    );
    return groups.map((_, index) => {
      const named = output.parents.find((parent) => parent.id === index);
      return named
        ? { name: named.name, description: named.description }
        : fallback[index];
    });
  } catch {
    return fallback;
  }
}

const PLACE_RULE =
  'Answer "new" when the topic is a distinct area that someone browsing these topics would want to see as its own group, even if a broad parent could technically hold it. Consider the new topics together: several related new topics usually mean a new area.';

/** New leaves under existing parents; a failed call places each leaf under its nearest parent. */
async function placeLeaves(
  models: TopicsModels,
  parents: TopicDefinition[],
  fresh: TopicDefinition[],
  onCost: (cost: Record<string, number>) => void,
): Promise<Map<string, string>> {
  const placed = new Map<string, string>();
  if (fresh.length === 0) return placed;
  try {
    const { output } = await hierarchyCall(
      models,
      `New fine-grained topics appeared. For each, decide whether it belongs under one of the existing parent topics, or whether it is a different area that none of the parents covers (answer "new"). ${PLACE_RULE}`,
      `Existing parent topics:\n${parents.map((parent, index) => `${index}. ${parent.name}: ${parent.description}`).join("\n")}\n\nNew topics:\n${fresh.map((leaf, index) => `Topic ${index}: ${line(leaf)}`).join("\n")}`,
      z.object({
        assign: z.array(
          z.object({
            id: z.number(),
            parent: z.union([z.number(), z.literal("new")]),
          }),
        ),
      }),
      4000,
      onCost,
    );
    fresh.forEach((leaf, index) => {
      const choice = output.assign.find((entry) => entry.id === index)?.parent;
      if (typeof choice === "number" && parents[choice])
        placed.set(leaf.topicVersionId, parents[choice].topicId);
    });
  } catch {
    for (const leaf of fresh)
      placed.set(leaf.topicVersionId, nearest(leaf, parents).topicId);
  }
  return placed;
}

/** Groups leaves that fit no parent into new parents; a failed call makes one new parent per leaf group of one. */
async function groupOrphans(
  models: TopicsModels,
  parents: TopicDefinition[],
  orphans: TopicDefinition[],
  onCost: (cost: Record<string, number>) => void,
) {
  try {
    const { output } = await hierarchyCall(
      models,
      `These new topics fit none of the existing parent topics (${parents.map((parent) => parent.name).join(", ")}). Group them into as few new parent topics as make sense; give each a short name (at most 6 words), a one-sentence description, and list its topics.`,
      orphans.map((leaf, index) => `Topic ${index}: ${line(leaf)}`).join("\n"),
      z.object({
        parents: z.array(
          z.object({
            name: z.string(),
            description: z.string(),
            topics: z.array(z.number()),
          }),
        ),
      }),
      4000,
      onCost,
    );
    const taken = new Set<number>();
    const groups = output.parents.flatMap((group) => {
      const children = group.topics.filter(
        (index) => orphans[index] && !taken.has(index),
      );
      children.forEach((index) => taken.add(index));
      return children.length > 0
        ? [
            {
              name: group.name,
              description: group.description,
              children: children.map((index) => orphans[index]),
            },
          ]
        : [];
    });
    const left = orphans.filter((_, index) => !taken.has(index));
    return left.length > 0
      ? [
          ...groups,
          { name: "Other new topics", description: "", children: left },
        ]
      : groups;
  } catch {
    return [{ name: "New topics", description: "", children: orphans }];
  }
}

function nearest(leaf: TopicDefinition, parents: TopicDefinition[]) {
  const unit = normalizeVector(leaf.centroid);
  let best = parents[0];
  let score = -Infinity;
  for (const parent of parents) {
    const similarity = unit.reduce(
      (sum, value, index) => sum + value * parent.centroid[index],
      0,
    );
    if (similarity > score) {
      score = similarity;
      best = parent;
    }
  }
  return best;
}
