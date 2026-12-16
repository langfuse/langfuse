// Parent topics above the leaves of a global map. Parents are sticky: a leaf keeps its parent and the
// model only places new leaves. They are regrouped (Ward, then named) only when there are none yet or
// one grew too broad and a regroup is narrower.
import { z } from "zod";
import type { TopicDefinition } from "@langfuse/shared/topics";
import type { TopicsModels } from "@langfuse/shared/topics/server";
import { normalizeVector, topicHash } from "./classifier";
import { hierarchyCall } from "./llm/models";

/** Fewer leaves than this get no parents. */
const MIN_LEAVES = 6;
/** Parents per leaf on a rebuild, and the most parents a rebuild makes. */
const LEAVES_PER_PARENT = 4;
const MAX_PARENTS = 20;
/** A rebuilt parent needs this many leaves; a parent created between rebases needs more. */
const MIN_CHILDREN = 2;
const MIN_NEW_CHILDREN = 3;
/** A matched parent keeps its name when this share of its leaves is the same. */
const KEEP_NAME_OVERLAP = 0.5;
/** A refit leaf this close to a previous leaf (cosine) keeps that leaf's parent on a rebase. */
const INHERIT_SIMILARITY = 0.9;
/** Share of the map's summaries above which a parent is too broad; rebuilt if a regroup stays below it. */
const MAX_PARENT_SHARE = 0.35;

const line = (leaf: TopicDefinition) => `${leaf.name}: ${leaf.description}`;

const PLACE_RULE =
  'Answer "new" when the topic is a distinct area that someone browsing these topics would want to see as its own group, even if a broad parent could technically hold it. Consider the new topics together: several related new topics usually mean a new area.';

export type HierarchyStats = {
  method: "rebuild" | "placement" | "sticky";
  rebuildReason?: "no_parents" | "broad_parent";
  parents: number;
  inherited: number;
  kept: number;
  created: number;
  renamed: number;
  placed: number;
  orphans: number;
  closest: number;
  nearest: number;
  folded: number;
  calls: number;
  failedCalls: number;
  wardMs: number;
  costDetails: Record<string, number>;
};

/**
 * Returns the run's leaves, each with its parent, followed by the parents (type "parent").
 * A carried leaf whose parent changes gets a new version of the same topic.
 */
export async function buildTopicHierarchy(input: {
  models: TopicsModels;
  runId: string;
  createdAt: string;
  facetName?: string;
  leaves: TopicDefinition[];
  previousLeaves: TopicDefinition[];
  previousParents: TopicDefinition[];
  /** Rebuild instead of placing: the leaf map was refit from scratch. */
  rebuild: boolean;
  /** The claim rule rebased the map: kept parents' names are checked once against their refit leaves. */
  checkNames: boolean;
  /** Summaries per leaf version in this run's cohort, to weight groups. */
  size: (leaf: TopicDefinition) => number;
}): Promise<{ topics: TopicDefinition[]; stats: HierarchyStats | null }> {
  const { leaves, runId, createdAt, size } = input;
  if (leaves.length < MIN_LEAVES) return { topics: leaves, stats: null };
  const stats: HierarchyStats = {
    method: "placement",
    parents: 0,
    inherited: 0,
    kept: 0,
    created: 0,
    renamed: 0,
    placed: 0,
    orphans: 0,
    closest: 0,
    nearest: 0,
    folded: 0,
    calls: 0,
    failedCalls: 0,
    wardMs: 0,
    costDetails: {},
  };
  const call = async <T>(
    system: string,
    body: string,
    schema: z.ZodType<T>,
  ): Promise<T | null> => {
    stats.calls++;
    try {
      const { output } = await hierarchyCall(
        input.models,
        system,
        body,
        schema,
        4000,
        (cost) => {
          for (const [key, value] of Object.entries(cost))
            stats.costDetails[key] = (stats.costDetails[key] ?? 0) + value;
        },
      );
      return output;
    } catch {
      stats.failedCalls++;
      return null;
    }
  };
  const known = new Map(input.previousParents.map((p) => [p.topicId, p]));
  // A leaf continues its topic's parent, also as a new version of the topic.
  const previousParentOf = new Map(
    input.previousLeaves.flatMap((leaf) =>
      leaf.parentTopicId && known.has(leaf.parentTopicId)
        ? [[leaf.topicId, leaf.parentTopicId] as const]
        : [],
    ),
  );
  const parentOf = new Map<string, string>(); // leaf topicId -> parent topicId
  const parents = new Map<string, TopicDefinition>();
  const parentVersion = (
    topicId: string,
    name: string,
    description: string,
    children: TopicDefinition[],
    method: string,
  ): TopicDefinition => ({
    projectId: leaves[0].projectId,
    topicVersionId: topicHash([runId, "parent", topicId]).slice(0, 48),
    topicId,
    createdByRunId: runId,
    createdAt,
    labels: [],
    name,
    description,
    centroid: weightedCentroid(children, size),
    radius: 0,
    representativeSummaries: [],
    metadata: { hierarchy: { method, children: children.length } },
    type: "parent",
  });

  // On a rebase the leaves are refit: a leaf keeps the parent of its continued topic or, failing that,
  // of a near previous leaf. Between rebases only continued topics keep theirs; new leaves are placed.
  const inherited = new Map<string, string>();
  const previousUnits = input.rebuild
    ? input.previousLeaves.flatMap((leaf) =>
        leaf.parentTopicId && known.has(leaf.parentTopicId)
          ? [
              {
                unit: normalizeVector(leaf.centroid),
                parentId: leaf.parentTopicId,
              },
            ]
          : [],
      )
    : [];
  for (const leaf of leaves) {
    const parentId = previousParentOf.get(leaf.topicId);
    if (parentId) {
      inherited.set(leaf.topicId, parentId);
      continue;
    }
    const unit = normalizeVector(leaf.centroid);
    let best: string | null = null;
    let score = INHERIT_SIMILARITY;
    for (const previous of previousUnits) {
      const similarity = dot(unit, previous.unit);
      if (similarity >= score) [best, score] = [previous.parentId, similarity];
    }
    if (best) inherited.set(leaf.topicId, best);
  }
  stats.inherited = inherited.size;

  const place = async () => {
    for (const parent of known.values()) parents.set(parent.topicId, parent);
    const fresh: TopicDefinition[] = [];
    for (const leaf of leaves) {
      const parentId = inherited.get(leaf.topicId);
      if (parentId) parentOf.set(leaf.topicId, parentId);
      else fresh.push(leaf);
    }
    const choices = [...known.values()];
    // The model's closest existing parent, used when a leaf's new area gets no parent of its own.
    const closest = new Map<string, string>();
    const orphans: TopicDefinition[] = [];
    if (fresh.length > 0) {
      const output = await call(
        `New fine-grained topics appeared${input.facetName ? ` in the facet "${input.facetName}"` : ""}. For each, decide whether it belongs under one of the existing parent topics, or whether it is a different area that none of the parents covers (answer "new"). ${PLACE_RULE} Also give, for every topic, the existing parent that is closest to it, even when you answer "new".`,
        `Existing parent topics:\n${choices.map((parent, index) => `${index}. ${parent.name}: ${parent.description}`).join("\n")}\n\nNew topics:\n${fresh.map((leaf, index) => `Topic ${index}: ${line(leaf)}`).join("\n")}`,
        z.object({
          assign: z.array(
            z.object({
              id: z.number(),
              parent: z.union([z.number(), z.literal("new")]),
              closest: z.number(),
            }),
          ),
        }),
      );
      fresh.forEach((leaf, index) => {
        const entry = output?.assign.find((answer) => answer.id === index);
        if (entry && choices[entry.closest])
          closest.set(leaf.topicId, choices[entry.closest].topicId);
        if (typeof entry?.parent === "number" && choices[entry.parent]) {
          parentOf.set(leaf.topicId, choices[entry.parent].topicId);
          stats.placed++;
        } else if (entry?.parent === "new") orphans.push(leaf);
        else {
          parentOf.set(leaf.topicId, nearest(leaf, choices).topicId);
          stats.nearest++;
        }
      });
    }
    stats.orphans = orphans.length;
    if (orphans.length >= MIN_NEW_CHILDREN) {
      const output = await call(
        `These new topics fit none of the existing parent topics (${choices.map((parent) => parent.name).join(", ")}). Group the ones that belong together into new parent topics; give each a short name (at most 6 words) that is distinct from the existing parents, a one-sentence description, and list its topics. Leave out topics that have no close partner.`,
        orphans
          .map((leaf, index) => `Topic ${index}: ${line(leaf)}`)
          .join("\n"),
        z.object({
          parents: z.array(
            z.object({
              name: z.string(),
              description: z.string(),
              topics: z.array(z.number()),
            }),
          ),
        }),
      );
      const taken = new Set<number>();
      output?.parents.forEach((group, position) => {
        const children = [
          ...new Set(group.topics.filter((index) => orphans[index])),
        ].filter((index) => !taken.has(index));
        if (children.length < MIN_NEW_CHILDREN) return;
        children.forEach((index) => taken.add(index));
        const id = topicHash([runId, "parent", "new", String(position)]).slice(
          0,
          48,
        );
        const members = children.map((index) => orphans[index]);
        parents.set(
          id,
          parentVersion(id, group.name, group.description, members, "new"),
        );
        stats.created++;
        for (const leaf of members) parentOf.set(leaf.topicId, id);
      });
    }
    // Orphans without a group of at least 3 go under the model's closest parent, else the nearest one.
    for (const leaf of orphans)
      if (!parentOf.has(leaf.topicId)) {
        const parentId = closest.get(leaf.topicId);
        if (parentId) stats.closest++;
        else stats.nearest++;
        parentOf.set(leaf.topicId, parentId ?? nearest(leaf, choices).topicId);
      }
    // A kept parent left with a single leaf is retired; the leaf joins the nearest parent with more.
    // As in a rebuild, the last two parents stay.
    const childCount = new Map<string, number>();
    for (const parentId of parentOf.values())
      childCount.set(parentId, (childCount.get(parentId) ?? 0) + 1);
    for (const leaf of leaves) {
      if (childCount.size <= 2) break;
      const parentId = parentOf.get(leaf.topicId)!;
      if (childCount.get(parentId) !== 1) continue;
      const others = [...parents.values()].filter(
        (parent) => (childCount.get(parent.topicId) ?? 0) >= MIN_CHILDREN,
      );
      if (others.length === 0) continue;
      const target = nearest(leaf, others).topicId;
      parentOf.set(leaf.topicId, target);
      childCount.delete(parentId);
      childCount.set(target, childCount.get(target)! + 1);
      stats.folded++;
    }
  };

  const regroup = () => {
    const k = Math.min(
      MAX_PARENTS,
      Math.max(2, Math.round(leaves.length / LEAVES_PER_PARENT)),
    );
    const started = Date.now();
    const groups = foldSmallGroups(
      ward(
        leaves.map((leaf) => normalizeVector(leaf.centroid)),
        leaves.map(size),
        k,
      ).map((members) => members.map((index) => leaves[index])),
      size,
    );
    stats.wardMs = Date.now() - started;
    return groups;
  };

  const rebuild = async (groups: TopicDefinition[][]) => {
    // Dominant successor over the inherited parents: a group and an old parent that are each
    // other's largest share keep the old ID.
    const oldChildren = new Map<string, Set<string>>();
    for (const [leafId, parentId] of inherited) {
      const set = oldChildren.get(parentId) ?? new Set<string>();
      set.add(leafId);
      oldChildren.set(parentId, set);
    }
    const overlap = (group: TopicDefinition[], parentId: string) =>
      group
        .filter((leaf) => inherited.get(leaf.topicId) === parentId)
        .reduce((sum, leaf) => sum + size(leaf), 0);
    const bestParent = groups.map((group) => {
      let best: string | null = null;
      let score = 0;
      for (const parentId of oldChildren.keys()) {
        const value = overlap(group, parentId);
        if (value > score) [best, score] = [parentId, value];
      }
      return best;
    });
    const bestGroup = new Map<string, number>();
    for (const parentId of oldChildren.keys()) {
      let best = -1;
      let score = 0;
      groups.forEach((group, index) => {
        const value = overlap(group, parentId);
        if (value > score) [best, score] = [index, value];
      });
      if (best >= 0) bestGroup.set(parentId, best);
    }
    const toName: {
      index: number;
      group: TopicDefinition[];
      previous?: TopicDefinition;
    }[] = [];
    const ids: string[] = [];
    groups.forEach((group, index) => {
      const old = bestParent[index];
      const matched = old !== null && bestGroup.get(old) === index;
      ids[index] = matched
        ? old
        : topicHash([runId, "parent", String(index)]).slice(0, 48);
      if (!matched) {
        toName.push({ index, group });
        return;
      }
      stats.kept++;
      const parent = known.get(old)!;
      const before = oldChildren.get(old)!;
      const same = group.filter((leaf) => before.has(leaf.topicId)).length;
      const union = new Set([...before, ...group.map((leaf) => leaf.topicId)]);
      if (same / union.size >= KEEP_NAME_OVERLAP)
        parents.set(
          old,
          parentVersion(old, parent.name, parent.description, group, "rebuild"),
        );
      else toName.push({ index, group, previous: parent });
    });
    const names = await nameGroups(
      call,
      toName.map(({ group, previous }) => ({
        leaves: [...group].sort((a, b) => size(b) - size(a)),
        previousName: previous?.name,
      })),
      [...parents.values()].map((parent) => parent.name),
      input.facetName,
    );
    toName.forEach(({ index, group, previous }, position) => {
      const id = ids[index];
      const { name, description } = names[position] ?? {
        name: previous?.name ?? `Group ${position + 1}`,
        description: previous?.description ?? "",
      };
      if (!previous) stats.created++;
      else if (name !== previous.name) stats.renamed++;
      parents.set(id, parentVersion(id, name, description, group, "rebuild"));
    });
    groups.forEach((group, index) => {
      for (const leaf of group) parentOf.set(leaf.topicId, ids[index]);
    });
  };

  const total = leaves.reduce((sum, leaf) => sum + size(leaf), 0);
  const largestShare = (groups: TopicDefinition[][]) =>
    Math.max(
      ...groups.map((group) =>
        group.reduce((sum, leaf) => sum + size(leaf), 0),
      ),
    ) / total;

  let regrouped: TopicDefinition[][] | null = null;
  if (known.size === 0) {
    regrouped = regroup();
    stats.rebuildReason = "no_parents";
  } else {
    stats.method = input.rebuild ? "sticky" : "placement";
    await place();
    // A too-broad parent is regrouped only when Ward can do better: it cannot split a dominant leaf
    // or balance a small map.
    const byParent = new Map<string, TopicDefinition[]>();
    for (const leaf of leaves) {
      const parentId = parentOf.get(leaf.topicId)!;
      byParent.set(parentId, [...(byParent.get(parentId) ?? []), leaf]);
    }
    if (largestShare([...byParent.values()]) > MAX_PARENT_SHARE) {
      const groups = regroup();
      if (largestShare(groups) <= MAX_PARENT_SHARE) {
        regrouped = groups;
        stats.rebuildReason = "broad_parent";
      }
    }
    if (!regrouped && input.checkNames) {
      const kept = [...byParent].filter(([parentId]) => known.has(parentId));
      const names = await nameGroups(
        call,
        kept.map(([parentId, children]) => ({
          leaves: [...children].sort((a, b) => size(b) - size(a)),
          previousName: known.get(parentId)!.name,
        })),
        [...parents.values()]
          .filter((parent) => !known.has(parent.topicId))
          .map((parent) => parent.name),
        input.facetName,
      );
      kept.forEach(([parentId, children], index) => {
        const previous = known.get(parentId)!;
        const answer = names[index];
        if (
          !answer ||
          (answer.name === previous.name &&
            answer.description === previous.description)
        )
          return;
        if (answer.name !== previous.name) stats.renamed++;
        parents.set(
          parentId,
          parentVersion(
            parentId,
            answer.name,
            answer.description,
            children,
            "name_check",
          ),
        );
      });
    }
  }
  if (regrouped) {
    stats.method = "rebuild";
    stats.created = 0;
    parentOf.clear();
    parents.clear();
    await rebuild(regrouped);
  }

  // A new parent on a carried version needs a new version of the same topic.
  const placedLeaves = leaves.map((leaf) => {
    const parentId = parentOf.get(leaf.topicId);
    if (!parentId || leaf.parentTopicId === parentId) return leaf;
    if (leaf.createdByRunId === runId)
      return { ...leaf, parentTopicId: parentId };
    return {
      ...leaf,
      topicVersionId: topicHash([
        runId,
        leaf.topicVersionId,
        "parent",
        parentId,
      ]).slice(0, 48),
      createdByRunId: runId,
      createdAt,
      costDetails: undefined,
      parentTopicId: parentId,
    };
  });
  // Parents without children are retired.
  const used = new Set(placedLeaves.map((leaf) => leaf.parentTopicId));
  const kept = [...parents.values()].filter((parent) =>
    used.has(parent.topicId),
  );
  stats.parents = kept.length;
  // The calls' cost goes to the first topic this run created, so the run's total includes it.
  const first =
    kept.find((parent) => parent.createdByRunId === runId) ??
    placedLeaves.find((leaf) => leaf.createdByRunId === runId);
  if (first && Object.keys(stats.costDetails).length > 0) {
    first.costDetails = { ...(first.costDetails ?? {}) };
    for (const [key, value] of Object.entries(stats.costDetails))
      first.costDetails[key] = (first.costDetails[key] ?? 0) + value;
  }
  return { topics: [...placedLeaves, ...kept], stats };
}

/**
 * Ward agglomeration of unit centroids weighted by size, down to k groups. Lance–Williams updates on
 * D(i,j) = 2·ni·nj/(ni+nj)·|ci−cj|², so each merge costs O(n) after the O(n²·d) start.
 */
function ward(centroids: number[][], sizes: number[], k: number): number[][] {
  const n = centroids.length;
  const weight = [...sizes];
  const members = centroids.map((_, index) => [index]);
  const alive = new Array<boolean>(n).fill(true);
  const distance = new Float64Array(n * n);
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      let squared = 0;
      for (let d = 0; d < centroids[a].length; d++)
        squared += (centroids[a][d] - centroids[b][d]) ** 2;
      const value =
        ((2 * weight[a] * weight[b]) / (weight[a] + weight[b])) * squared;
      distance[a * n + b] = value;
      distance[b * n + a] = value;
    }
  for (let groups = n; groups > k; groups--) {
    let best = Infinity;
    let left = -1;
    let right = -1;
    for (let a = 0; a < n; a++) {
      if (!alive[a]) continue;
      for (let b = a + 1; b < n; b++)
        if (alive[b] && distance[a * n + b] < best) {
          best = distance[a * n + b];
          left = a;
          right = b;
        }
    }
    const [wa, wb] = [weight[left], weight[right]];
    for (let c = 0; c < n; c++) {
      if (!alive[c] || c === left || c === right) continue;
      const wc = weight[c];
      const value =
        ((wc + wa) * distance[c * n + left] +
          (wc + wb) * distance[c * n + right] -
          wc * best) /
        (wc + wa + wb);
      distance[c * n + left] = value;
      distance[left * n + c] = value;
    }
    weight[left] = wa + wb;
    members[left].push(...members[right]);
    alive[right] = false;
  }
  return members.filter((_, index) => alive[index]);
}

/** Groups below the minimum join the group whose centroid is nearest. */
function foldSmallGroups(
  groups: TopicDefinition[][],
  size: (leaf: TopicDefinition) => number,
): TopicDefinition[][] {
  const result = groups.filter((group) => group.length > 0);
  for (;;) {
    const small = result.findIndex((group) => group.length < MIN_CHILDREN);
    if (small < 0 || result.length <= 2) return result;
    const [members] = result.splice(small, 1);
    const centroid = weightedCentroid(members, size);
    let best = result[0];
    let score = -Infinity;
    for (const group of result) {
      const similarity = dot(centroid, weightedCentroid(group, size));
      if (similarity > score) [best, score] = [group, similarity];
    }
    best.push(...members);
  }
}

function dot(left: number[], right: number[]) {
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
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

function nearest(leaf: TopicDefinition, parents: TopicDefinition[]) {
  const unit = normalizeVector(leaf.centroid);
  let best = parents[0];
  let score = -Infinity;
  for (const parent of parents) {
    const similarity = dot(unit, parent.centroid);
    if (similarity > score) [best, score] = [parent, similarity];
  }
  return best;
}

/**
 * Names each group from its largest leaves. A group with a previous name keeps it when it still fits.
 * Groups the answer misses are asked once more; then they stay unnamed (null).
 */
async function nameGroups(
  call: <T>(
    system: string,
    body: string,
    schema: z.ZodType<T>,
  ) => Promise<T | null>,
  groups: { leaves: TopicDefinition[]; previousName?: string }[],
  takenNames: string[],
  facetName: string | undefined,
) {
  const names = new Map<number, { name: string; description: string }>();
  for (let attempt = 0; attempt < 2; attempt++) {
    const missing = groups
      .map((group, index) => ({ ...group, index }))
      .filter(({ index }) => !names.has(index));
    if (missing.length === 0) break;
    const output = await call(
      `Each group below lists fine-grained topics of traces${facetName ? ` in the facet "${facetName}"` : ""}. Give each group a short parent topic name (at most 6 words) that is specific to its topics and distinct from the other groups${takenNames.length > 0 ? " and from these existing parent topics" : ""}, and a one-sentence description that covers its topics. When a group shows a previous name, keep it unless it no longer fits the group's topics.${takenNames.length > 0 ? `\n\nExisting parent topics: ${takenNames.join("; ")}` : ""}`,
      missing
        .map(
          ({ leaves, previousName, index }) =>
            `Group ${index}:${previousName ? ` (previous name: ${previousName})` : ""}\n${leaves
              .slice(0, 12)
              .map((leaf) => `- ${line(leaf)}`)
              .join("\n")}`,
        )
        .join("\n\n"),
      z.object({
        parents: z.array(
          z.object({
            id: z.number(),
            name: z.string(),
            description: z.string(),
          }),
        ),
      }),
    );
    for (const parent of output?.parents ?? [])
      if (missing.some(({ index }) => index === parent.id))
        names.set(parent.id, {
          name: parent.name,
          description: parent.description,
        });
  }
  return groups.map((_, index) => names.get(index) ?? null);
}
