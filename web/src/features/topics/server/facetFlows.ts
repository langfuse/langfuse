import { getTopicFacetFlowCounts } from "@langfuse/shared/src/server";
import { listTopicFacets } from "@langfuse/shared/topics/server";
import { UNGROUPED_ID } from "../topicInputSchemas";
import { facetMapCounts, resolveFacetMaps } from "./currentResults";

type TopicFlowNode = {
  /** Unique inside its column. */
  key: string;
  name: string;
  kind: "topic" | "group" | "other" | "unassigned";
  /** Topic ids of the facet's current results that the node stands for. */
  topicIds: string[];
  /** Traces. */
  count: number;
};

type TopicFlows = {
  columns: { facetId: string; name: string; nodes: TopicFlowNode[] }[];
  /** Traces two nodes of neighbouring columns share. */
  links: {
    sourceFacetId: string;
    sourceKey: string;
    targetFacetId: string;
    targetKey: string;
    count: number;
  }[];
};

const OTHER_KEY = "other";
const UNASSIGNED_KEY = "unassigned";

type FacetResult = Pick<
  Awaited<ReturnType<typeof facetMapCounts>>[number],
  "groups" | "topics"
>;

/**
 * A facet's nodes before counting: its groups and ungrouped topics, or its
 * topics alone, split by the facet's current topic counts into the largest
 * `maxNodes` and the rest. Topics of a hidden group always join the rest.
 */
export function facetNodes(
  facet: FacetResult,
  options: {
    grouped: boolean;
    maxNodes: number;
    hiddenGroupIds: readonly string[];
  },
) {
  const { grouped, maxNodes } = options;
  const hidden = new Set(options.hiddenGroupIds);
  const groupIds = new Set(facet.groups.map((group) => group.id));
  const groupOf = (topic: FacetResult["topics"][number]) =>
    topic.groupId !== null && groupIds.has(topic.groupId)
      ? topic.groupId
      : UNGROUPED_ID;
  const groups = grouped ? facet.groups : [];
  const candidates = [
    ...groups.flatMap((group) => {
      const topics = facet.topics.filter((topic) => topic.groupId === group.id);
      if (topics.length === 0) return [];
      return [
        {
          key: `group:${group.id}`,
          name: group.name,
          kind: "group" as const,
          hidden: hidden.has(group.id),
          topicIds: topics.map((topic) => topic.id),
          estimate: topics.reduce((sum, topic) => sum + topic.count, 0),
        },
      ];
    }),
    ...facet.topics
      .filter((topic) => !grouped || groupOf(topic) === UNGROUPED_ID)
      .map((topic) => ({
        key: `topic:${topic.id}`,
        name: topic.name,
        kind: "topic" as const,
        hidden: hidden.has(groupOf(topic)),
        topicIds: [topic.id],
        estimate: topic.count,
      })),
  ].toSorted((a, b) => b.estimate - a.estimate);
  const visible = candidates.filter((node) => !node.hidden);
  return {
    kept: visible.slice(0, maxNodes),
    folded: [
      ...visible.slice(maxNodes),
      ...candidates.filter((node) => node.hidden),
    ],
  };
}

/**
 * One column per facet of a map, in the order of `facetIds`, with the traces
 * each node holds and the traces two nodes of neighbouring columns share.
 * Facets outside the map or without a completed map are left out. A trace
 * without a topic in a facet counts as unassigned there, so every column
 * sums to the same traces.
 */
export async function topicFacetFlows(input: {
  projectId: string;
  ruleId?: string;
  analysisId?: string;
  facetIds: string[];
  grouped: boolean;
  maxNodes: number;
  /** Per facet id, the groups whose topics fold into Other. */
  hiddenGroupIds: Record<string, string[]>;
}): Promise<TopicFlows> {
  const facetIds = [...new Set(input.facetIds)];
  const facets = (await listTopicFacets(input.projectId)).filter((facet) =>
    facetIds.includes(facet.id),
  );
  const maps = (await resolveFacetMaps(input.projectId, input, facets))
    .flatMap((map) => (map.run ? [{ ...map, run: map.run }] : []))
    .toSorted(
      (a, b) => facetIds.indexOf(a.facet.id) - facetIds.indexOf(b.facet.id),
    );
  if (maps.length === 0) return { columns: [], links: [] };

  const results = await facetMapCounts(input.projectId, maps, {
    skipSummaryCounts: true,
  });
  const columns = maps.flatMap((map) => {
    const result = results.find((item) => item.facetId === map.facet.id);
    return result
      ? [
          {
            map,
            result,
            ...facetNodes(result, {
              grouped: input.grouped,
              maxNodes: input.maxNodes,
              hiddenGroupIds: input.hiddenGroupIds[result.facetId] ?? [],
            }),
          },
        ]
      : [];
  });
  const counts = await getTopicFacetFlowCounts({
    projectId: input.projectId,
    facets: columns.map(({ map, kept }) => ({
      facetId: map.facet.id,
      runId: map.run.id,
      window: map.window,
      buckets: new Map(
        kept.flatMap((node) =>
          node.topicIds.map((topicId) => [topicId, node.key] as const),
        ),
      ),
    })),
    otherBucket: OTHER_KEY,
    unassignedBucket: UNASSIGNED_KEY,
  });
  const countOf = (facetId: string, key: string) =>
    counts.buckets.find(
      (bucket) => bucket.facetId === facetId && bucket.bucket === key,
    )?.count ?? 0;

  return {
    columns: columns.map(({ result, kept, folded }) => {
      const nodes: TopicFlowNode[] = [
        ...kept
          .map((node) => ({
            key: node.key,
            name: node.name,
            kind: node.kind,
            topicIds: node.topicIds,
            count: countOf(result.facetId, node.key),
          }))
          .toSorted((a, b) => b.count - a.count),
        {
          key: OTHER_KEY,
          name: "Other",
          kind: "other",
          topicIds: folded.flatMap((node) => node.topicIds),
          count: countOf(result.facetId, OTHER_KEY),
        },
        {
          key: UNASSIGNED_KEY,
          name: "Unassigned",
          kind: "unassigned",
          topicIds: [],
          count: countOf(result.facetId, UNASSIGNED_KEY),
        },
      ];
      return {
        facetId: result.facetId,
        name: result.name,
        nodes: nodes.filter((node) => node.count > 0),
      };
    }),
    links: counts.pairs.map((pair) => ({
      sourceFacetId: pair.sourceFacetId,
      sourceKey: pair.sourceBucket,
      targetFacetId: pair.targetFacetId,
      targetKey: pair.targetBucket,
      count: pair.count,
    })),
  };
}
