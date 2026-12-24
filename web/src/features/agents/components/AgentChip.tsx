import { Metric } from "@/src/components/design-system/Metric/Metric";
import { AgentHoverCard } from "./AgentHoverCard";
import { AgentMarkTile } from "./AgentMarkTile";

/** An agent as a chip: its mark and name. Opens the agent; hovering shows its summary. */
export function AgentChip({
  projectId,
  name,
  href,
}: {
  projectId: string;
  name: string;
  href: string;
}) {
  return (
    <AgentHoverCard projectId={projectId} name={name}>
      {({ getTriggerProps }) => (
        <Metric {...getTriggerProps()} href={href} noCapture>
          <AgentMarkTile name={name} />
          <span
            className="truncate py-0.5 underline-offset-2 group-hover/metric:underline"
            title={name}
          >
            {name}
          </span>
        </Metric>
      )}
    </AgentHoverCard>
  );
}
