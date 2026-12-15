import Link from "next/link";
import { useTheme } from "next-themes";
import { type ReactNode } from "react";
import { type AbsoluteTimeRange, TIME_RANGES } from "@langfuse/shared";
import { AvatarGroup } from "@/src/components/design-system/AvatarGroup/AvatarGroup";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { type AgentPath, topAgentPaths } from "../lib/agentPaths";
import { AGENT_TABLE_WIDTH } from "../lib/agentViewSwitches";
import { agentAvatarSrc } from "../marks/agentAvatars";

const MAX_PATHS = 7;
const MAX_AVATARS = 4;

function PathsCard({
  projectId,
  inspected,
  skipped,
  paths,
  hrefOf,
}: {
  projectId: string;
  inspected: number;
  skipped: number;
  paths: AgentPath[];
  hrefOf: (agent: string) => string;
}) {
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  const { timeRange } = useDashboardDateRange({
    defaultRelativeAggregation: "last7Days",
    persistAsDefault: false,
  });
  // The picked timeframe: "In the last 7 days", or the dates of a custom one.
  const period =
    "range" in timeRange
      ? "In the " +
        TIME_RANGES[timeRange.range as keyof typeof TIME_RANGES].label
          .toLowerCase()
          .replace(/^past /, "last ")
      : formatDateRange(timeRange.from, timeRange.to);
  return (
    <section aria-label="Top paths">
      <Card>
        <div className="flex flex-col gap-0.5 border-b px-4 py-3">
          <h3 className="text-sm font-bold">Top paths</h3>
          <p className="text-muted-foreground text-xs">
            {period} · {inspected} inspected
            {skipped > 0 ? " · " + skipped + " skipped" : ""}
          </p>
        </div>
        <ul className="flex flex-col divide-y">
          {paths.map((path) => {
            const last = path.agents[path.agents.length - 1];
            const before = path.agents.slice(0, -1);
            return (
              <li
                key={JSON.stringify(path.agents)}
                className="flex items-center gap-3 px-4 py-2.5"
              >
                <span className="flex min-w-24 shrink-0">
                  <AvatarGroup
                    max={MAX_AVATARS}
                    label={
                      path.agents.length === 1
                        ? "1 agent"
                        : path.agents.length + " agents"
                    }
                    avatars={path.agents.map((agent) => ({
                      id: agent,
                      displayName: agent,
                      email: null,
                      src: agentAvatarSrc(agent, mode),
                    }))}
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <Link
                    href={hrefOf(last)}
                    prefetch={false}
                    className="ph-no-capture focus-visible:ring-ring truncate rounded-sm text-sm font-bold underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-hidden"
                    title={last}
                  >
                    {last}
                  </Link>
                  <span className="text-muted-foreground text-xs">
                    {before.length > 0
                      ? "via " + before.join(" → ")
                      : "Single agent"}
                  </span>
                </span>
                <Link
                  href={{
                    pathname:
                      "/project/" +
                      projectId +
                      "/traces/" +
                      encodeURIComponent(path.example.traceId),
                    query: {
                      observation: path.example.observationId,
                      timestamp: path.example.startTime,
                    },
                  }}
                  prefetch={false}
                  aria-label={
                    "Open example trace for " + path.agents.join(" → ")
                  }
                  title="Open example trace"
                  className="text-muted-foreground hover:text-foreground shrink-0 font-mono text-xs tabular-nums hover:underline"
                >
                  {path.traces} ↗
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

/** The agent cards, with the agent sequences recent traces run through most beside them. */
export function AgentTopPaths({
  projectId,
  range,
  hrefOf,
  fill = false,
  children,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  hrefOf: (agent: string) => string;
  /** For a table that scrolls in its own box: takes the height left on the page, and seven tenths of a wide one. */
  fill?: boolean;
  /** The agents, as cards or a table. */
  children: ReactNode;
}) {
  const query = useAgentRecentCalls(projectId, range);
  const traces = query.data?.traces ?? [];
  const paths = topAgentPaths(traces, MAX_PATHS);
  const failed =
    query.isError || (traces.length === 0 && !!query.data?.skippedTraceCount);
  if (!query.isPending && !failed && paths.length === 0) return children;
  function renderSidebar() {
    if (failed) {
      return (
        <div role="status" className="flex items-center gap-2 text-sm">
          Couldn’t inspect recent traces.
          <Button
            size="sm"
            text="Retry"
            variant="outline"
            onClick={() => query.refetch()}
          />
        </div>
      );
    }
    if (query.isPending) {
      return (
        <SkeletonGroup>
          <div className="bg-skeleton h-96 rounded-lg" />
        </SkeletonGroup>
      );
    }
    return (
      <PathsCard
        projectId={projectId}
        inspected={traces.length}
        skipped={query.data?.skippedTraceCount ?? 0}
        paths={paths}
        hrefOf={hrefOf}
      />
    );
  }
  return (
    <div
      className={"@container" + (fill ? " flex min-h-0 flex-1 flex-col" : "")}
    >
      <div
        className={
          "flex flex-col gap-3 @5xl:flex-row" +
          (fill
            ? " @5xl:min-h-0 @5xl:flex-1 " + AGENT_TABLE_WIDTH
            : " @5xl:items-start")
        }
      >
        <div
          className={
            "min-w-0 flex-1" + (fill ? " flex flex-col @5xl:min-h-0" : "")
          }
        >
          {children}
        </div>
        <div
          className={
            "@5xl:w-96 @5xl:shrink-0" + (fill ? " @5xl:overflow-y-auto" : "")
          }
        >
          {renderSidebar()}
        </div>
      </div>
    </div>
  );
}
