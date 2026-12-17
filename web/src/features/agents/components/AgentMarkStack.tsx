import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { Metric } from "@/src/components/design-system/Metric/Metric";
import { AgentMarkTile } from "./AgentMarkTile";

/** Several agents as one stack of marks; the hover card lists them and a name runs its `onSelect`. */
export function AgentMarkStack({
  agents,
  max = 4,
}: {
  agents: Array<{ name: string; onSelect: () => void }>;
  /** Marks shown before the rest collapse into the count. */
  max?: number;
}) {
  const label = agents.length + " agents";
  return (
    <HoverCard
      openDelay={150}
      closeDelay={100}
      placement="bottom-start"
      content={
        <div
          className="ph-no-capture flex max-h-72 w-64 flex-col gap-2 overflow-y-auto p-3"
          role="group"
          aria-label={label}
        >
          <p className="text-xs font-bold">{label}</p>
          <ul className="flex flex-col gap-1">
            {agents.map((agent) => (
              <li key={agent.name} className="flex min-w-0">
                <button
                  type="button"
                  className="inline-flex min-w-0 cursor-pointer"
                  onClick={agent.onSelect}
                >
                  <Metric noCapture>
                    <AgentMarkTile name={agent.name} />
                    <span
                      className="truncate py-0.5 underline-offset-2 group-hover/metric:underline"
                      title={agent.name}
                    >
                      {agent.name}
                    </span>
                  </Metric>
                </button>
              </li>
            ))}
          </ul>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <Metric {...getTriggerProps()}>
          <span className="inline-flex items-center -space-x-1">
            {agents.slice(0, max).map((agent) => (
              <span
                key={agent.name}
                className="ring-background relative inline-flex shrink-0 rounded-full ring-2"
              >
                <AgentMarkTile name={agent.name} />
              </span>
            ))}
          </span>
          <span className="py-0.5">{label}</span>
        </Metric>
      )}
    </HoverCard>
  );
}
