import { getTopicFacetFlowCounts } from "@langfuse/shared/src/server";
import { listTopicFacets } from "@langfuse/shared/topics/server";
import { facetMapCounts, resolveFacetMaps } from "./currentResults";
import { facetNodes } from "./facetNodes";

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
