import { UNGROUPED_ID } from "../topicInputSchemas";
import { type facetMapCounts } from "./currentResults";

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
