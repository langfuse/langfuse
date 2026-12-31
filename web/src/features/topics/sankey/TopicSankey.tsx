import { useMemo } from "react";
import { AgentFanOut } from "@/src/features/agents/components/fanout/AgentFanOut";
import { topicFanOut, type TopicFlows } from "./topicFlows";

const noLink = () => null;

/** Height per bar of the fullest column, so ten topics plus Other keep readable bars. */
const ROW = 66;
const MIN_HEIGHT = 612;
/** Shortest bar. A smaller count stays visible without shrinking the taller bars. */
const MIN_BAR = 8;

/** Traces across the facets of a map: a column per facet, a band per pair of topics a trace carries. */
export function TopicSankey({
  flows,
  showUnassigned,
}: {
  flows: TopicFlows;
  showUnassigned: boolean;
}) {
  const chart = useMemo(
    () => topicFanOut(flows, showUnassigned),
    [flows, showUnassigned],
  );
  const rows = Math.max(0, ...flows.columns.map((each) => each.nodes.length));
  return (
    <AgentFanOut
      nodes={chart.nodes}
      links={chart.links}
      steps={chart.steps}
      colorMode="topics"
      colorSlotOf={(id) => chart.slots.get(id) ?? 0}
      label="Topic flows"
      spread
      minBar={MIN_BAR}
      height={Math.max(MIN_HEIGHT, rows * ROW)}
      hrefOf={noLink}
      tracesHrefOf={noLink}
    />
  );
}
