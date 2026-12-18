import {
  type FanOutLink,
  type FanOutNode,
} from "@/src/features/agents/components/fanout/fanOutLayout";
import { type RouterOutputs } from "@/src/utils/api";

/** Columns and links as the server counts them. */
export type TopicFlows = RouterOutputs["topics"]["facetFlows"];

const idOf = (facetId: string, key: string) => facetId + ":" + key;

/**
 * One column per facet. Bars are its topics or groups, bands the traces two neighbouring bars share.
 * Shares are taken of every trace, also when unassigned is hidden.
 */
export function topicFanOut(flows: TopicFlows, showUnassigned: boolean) {
  const slots = new Map<string, number>();
  const whole = (flows.columns[0]?.nodes ?? []).reduce(
    (sum, node) => sum + node.count,
    0,
  );
  const nodes = flows.columns.flatMap((column, index) => {
    let rank = 0;
    return column.nodes
      .filter(
        (node) =>
          node.count > 0 && (showUnassigned || node.kind !== "unassigned"),
      )
      .map((node): FanOutNode => {
        const id = idOf(column.facetId, node.key);
        const colored = node.kind === "topic" || node.kind === "group";
        if (colored) {
          slots.set(id, rank);
          rank += 1;
        }
        return {
          id,
          name: node.name,
          kind: colored ? "agent" : "other",
          column: index,
          value: node.count,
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
