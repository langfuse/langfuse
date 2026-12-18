import { useMemo } from "react";
import { AgentFanOut } from "@/src/features/agents/components/fanout/AgentFanOut";
import { topicFanOut, type TopicFlows } from "./topicFlows";

const noLink = () => null;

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
  return (
    <AgentFanOut
      nodes={chart.nodes}
      links={chart.links}
      steps={chart.steps}
      colorMode="topics"
      colorSlotOf={(id) => chart.slots.get(id) ?? 0}
      label="Topic flows"
      spread
      hrefOf={noLink}
      tracesHrefOf={noLink}
    />
  );
}
