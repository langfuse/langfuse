import {
  type FanOutLink,
  type FanOutNode,
} from "@/src/features/agents/components/fanout/fanOutLayout";
import { type RouterOutputs } from "@/src/utils/api";

/** Columns and links as the server counts them. */
export type TopicFlows = RouterOutputs["topics"]["facetFlows"];

type TopicFlowNode = TopicFlows["columns"][number]["nodes"][number];

const isColored = (node: TopicFlowNode) =>
  node.kind === "topic" || node.kind === "group";

const idOf = (facetId: string, key: string) => facetId + ":" + key;

/**
 * One column per facet. Bars are its topics or groups, bands the traces two neighbouring bars share.
 * Other and Unassigned are drawn no taller than the column's largest topic, and every column fills
 * the same height, so the topics stay readable. Counts stay true.
 */
export function topicFanOut(flows: TopicFlows, showUnassigned: boolean) {
  const slots = new Map<string, number>();
  const whole = (flows.columns[0]?.nodes ?? []).reduce(
    (sum, node) => sum + node.count,
    0,
  );
  const nodes = flows.columns.flatMap((column, index) => {
    let rank = 0;
    const counted = column.nodes.filter((node) => node.count > 0);
    const assigned = counted.filter((node) => node.kind !== "unassigned");
    // A facet with only unassigned traces keeps its bar, so the columns stay joined.
    const shown = showUnassigned || assigned.length === 0 ? counted : assigned;
    const largest = Math.max(
      0,
      ...shown.filter(isColored).map((node) => node.count),
    );
    const sizeOf = (node: TopicFlowNode) =>
      isColored(node) || largest === 0
        ? node.count
        : Math.min(node.count, largest);
    const total = shown.reduce((sum, node) => sum + sizeOf(node), 0);
    return shown.map((node): FanOutNode => {
      const id = idOf(column.facetId, node.key);
      const colored = isColored(node);
      if (colored) {
        slots.set(id, rank);
        rank += 1;
      }
      return {
        id,
        name:
          node.kind === "other"
            ? `${node.name} (${node.topicIds.length} ${node.topicIds.length === 1 ? "topic" : "topics"})`
            : node.name,
        kind: colored ? "agent" : "other",
        column: index,
        value: node.count,
        drawnValue: (sizeOf(node) / total) * whole,
        columnCount: whole,
      };
    });
  });
  const drawn = new Set(nodes.map((node) => node.id));
  const links = flows.links.flatMap((link): FanOutLink[] => {
    const source = idOf(link.sourceFacetId, link.sourceKey);
    const target = idOf(link.targetFacetId, link.targetKey);
    return link.count > 0 && drawn.has(source) && drawn.has(target)
      ? [{ source, target, value: link.count }]
      : [];
  });
  return {
    steps: flows.columns.map((column) => column.name),
    nodes,
    links,
    /** A bar's rank among the coloured bars of its column. */
    slots,
    whole,
  };
}
