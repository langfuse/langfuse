import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "@langfuse/icons";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Card } from "@/src/components/design-system/Card/Card";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { compactNumberFormatter } from "@/src/utils/numbers";
import { type AgentName } from "../lib/discovery";
import { activityValues, agentQuery } from "../lib/agentQueries";
import { agentHref } from "../lib/agentLinks";
import { useNearViewport } from "../hooks/useNearViewport";
import { AgentSparkline } from "./AgentSparkline";

export function AgentGalleryCard({
  projectId,
  agent,
  range,
}: {
  projectId: string;
  agent: AgentName;
  range: AbsoluteTimeRange;
}) {
  const { ref, visible } = useNearViewport();
  const [attempt, setAttempt] = useState(0);
  const query = useScheduledDashboardExecuteQuery(
    {
      projectId,
      agentScope: { name: agent.name },
      version: "v2",
      query: agentQuery(range, "activity"),
    },
    {
      queryId: "agents:card:" + agent.name,
      enabled: visible,
      refreshKey: attempt,
      retry: 1,
      trpc: { context: { skipBatch: true } },
    },
  );
  const count = query.data?.reduce(
    (sum, row) => sum + Number(row.count_count ?? 0),
    0,
  );
  const label = count === undefined ? "Estimated observations" : "Observations";
  const displayCount = count ?? agent.estimate;
  const formattedCount = (() => {
    if (displayCount === null || displayCount === undefined) return "—";
    return (
      (count === undefined ? "≈ " : "") + compactNumberFormatter(displayCount)
    );
  })();
  const href = agentHref(projectId, agent.name, range);
  return (
    <div ref={ref}>
      <Card>
        <article
          className="ph-no-capture flex flex-col gap-4 p-4"
          aria-label={agent.name}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h2
              className="min-w-0 flex-1 truncate text-sm font-bold"
              title={agent.name}
            >
              <Link
                href={href}
                prefetch={false}
                className="focus-visible:ring-ring rounded-sm after:absolute after:inset-0 focus-visible:ring-2 focus-visible:outline-hidden"
              >
                {agent.name}
              </Link>
            </h2>
            <span className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
              <ArrowUpRight aria-hidden color="default" />
            </span>
          </div>
          <dl>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="h-7 text-xl font-bold tabular-nums">
              {formattedCount}
            </dd>
          </dl>
          <div className="flex h-9 items-center" aria-busy={query.isPending}>
            {query.isPending && (
              <SkeletonGroup className="w-full">
                <div className="bg-skeleton h-9 rounded" />
              </SkeletonGroup>
            )}
            {query.isError && (
              <div className="relative z-1 flex w-full items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs" role="status">
                  Activity unavailable
                </span>
                <Button
                  text="Retry"
                  variant="ghost"
                  size="sm"
                  onClick={() => setAttempt(attempt + 1)}
                />
              </div>
            )}
            {query.isSuccess && count === 0 && (
              <span className="text-muted-foreground text-xs">
                No observations in this period
              </span>
            )}
            {query.isSuccess && count !== 0 && (
              <AgentSparkline
                values={activityValues(query.data ?? [], range)}
              />
            )}
          </div>
          <details className="text-muted-foreground relative z-1 text-xs">
            <summary className="hover:text-foreground w-fit cursor-pointer rounded-sm focus-visible:outline-2">
              Source fields
            </summary>
            <ul className="mt-2 flex flex-col gap-1 break-all">
              {agent.keys.length > 0 ? (
                agent.keys.map((key) => <li key={key}>{key}</li>)
              ) : (
                <li>Refreshing stored fields…</li>
              )}
            </ul>
          </details>
        </article>
      </Card>
    </div>
  );
}
