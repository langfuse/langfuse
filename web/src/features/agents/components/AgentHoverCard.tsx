import { Fragment, useState, type ComponentProps } from "react";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { formatLatency } from "@/src/fns/formatting/formatLatency.pure";
import { useAgentCostTotal } from "../hooks/useAgentCostTotal";
import { useAgentLatencyP95 } from "../hooks/useAgentLatencyP95";
import { useAgentListCounts } from "../hooks/useAgentListCounts";
import { AgentMarkTile } from "./AgentMarkTile";

const WEEK = 7 * 24 * 3_600_000;

function AgentSummary({
  projectId,
  name,
}: {
  projectId: string;
  name: string;
}) {
  const [range] = useState(() => {
    const to = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    return { from: new Date(to.getTime() - WEEK), to };
  });
  const runs = useAgentListCounts(projectId, [name], range, "runs");
  const cost = useAgentCostTotal(projectId, [name], range, true);
  const latency = useAgentLatencyP95(projectId, name, range);
  const count = runs.data?.get(name);
  const facts = [
    {
      label: "Runs",
      pending: runs.isPending,
      value: count == null ? "–" : formatNumber(count, { notation: "compact" }),
    },
    {
      label: "Cost",
      pending: cost.isPending,
      value:
        cost.data == null ? "–" : formatUsd(cost.data, { style: "adaptive" }),
    },
    {
      label: "Latency",
      pending: latency.isPending,
      value: latency.data === null ? "–" : formatLatency(latency.data),
    },
  ];
  return (
    <div className="ph-no-capture flex w-64 flex-col px-3">
      <div className="flex items-center gap-2 border-b py-2.5">
        <AgentMarkTile name={name} size="lg" />
        <span className="truncate text-sm font-bold" title={name}>
          {name}
        </span>
      </div>
      <div className="flex flex-col gap-1.5 py-2.5">
        <p className="text-muted-foreground text-xs">Last 7 days</p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5">
          {facts.map((fact) => (
            <Fragment key={fact.label}>
              <dt className="text-sm">{fact.label}</dt>
              <dd className="text-right font-mono text-xs tabular-nums">
                {fact.pending ? (
                  <SkeletonGroup>
                    <span className="bg-skeleton inline-block h-4 w-10 rounded align-middle" />
                  </SkeletonGroup>
                ) : (
                  fact.value
                )}
              </dd>
            </Fragment>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** An agent's mark, name and last week's numbers, shown while its trigger is hovered. */
export function AgentHoverCard({
  projectId,
  name,
  children,
}: {
  projectId: string;
  name: string;
  children: ComponentProps<typeof HoverCard>["children"];
}) {
  return (
    <HoverCard
      openDelay={300}
      closeDelay={100}
      placement="bottom-start"
      content={<AgentSummary projectId={projectId} name={name} />}
    >
      {children}
    </HoverCard>
  );
}
