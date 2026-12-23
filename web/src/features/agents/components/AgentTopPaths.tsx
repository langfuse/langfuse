import Link from "next/link";
import { useTheme } from "next-themes";
import { type ReactNode } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { AvatarGroup } from "@/src/components/design-system/AvatarGroup/AvatarGroup";
import { Card } from "@/src/components/design-system/Card/Card";
import { AgentSampleStatus } from "./AgentSampleStatus";
import { formatDateRange } from "@/src/utils/date-range-utils";
import type { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { type AgentPath, topAgentPaths } from "../lib/agentPaths";
import { agentAvatarSrc } from "../marks/agentAvatars";

const MAX_PATHS = 7;
const MAX_AVATARS = 4;

function PathsList({
  projectId,
  paths,
  hrefOf,
}: {
  projectId: string;
  paths: AgentPath[];
  hrefOf: (agent: string) => string;
}) {
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  return (
    <ul className="ph-no-capture flex flex-col divide-y">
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
              aria-label={"Open example trace for " + path.agents.join(" → ")}
              title="Open example trace"
              className="text-muted-foreground hover:text-foreground shrink-0 font-mono text-xs tabular-nums hover:underline"
            >
              {path.traces}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The agents, with the agent sequences recent traces run through most beside them. */
export function AgentTopPaths({
  inspection,
  projectId,
  range,
  hrefOf,
  children,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  inspection: ReturnType<typeof useAgentRecentCalls>;
  hrefOf: (agent: string) => string;
  /** The agents. */
  children: ReactNode;
}) {
  const traces = inspection.data?.traces ?? [];
  const paths = topAgentPaths(traces, MAX_PATHS);
  return (
    <div className="@container">
      <div className="flex flex-col gap-3 @5xl:flex-row @5xl:items-start">
        <div className="min-w-0 flex-1">{children}</div>
        <div className="@5xl:w-96 @5xl:shrink-0">
          <section aria-label="Top paths">
            <Card>
              <div className="flex flex-col gap-0.5 border-b px-4 py-3">
                <h3 className="text-sm font-bold">Top paths</h3>
                <p className="text-muted-foreground text-xs">
                  {formatDateRange(range.from, range.to)}
                </p>
              </div>
              <AgentSampleStatus sample={inspection} />
              {paths.length === 0 &&
                inspection.data &&
                inspection.data.calls.length > 0 && (
                  <p className="text-muted-foreground px-4 py-3 text-xs">
                    No full paths in this period. Include the first agent in the
                    date range and check that every parent run has a name.
                  </p>
                )}
              {paths.length > 0 && (
                <PathsList
                  projectId={projectId}
                  paths={paths}
                  hrefOf={hrefOf}
                />
              )}
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}
