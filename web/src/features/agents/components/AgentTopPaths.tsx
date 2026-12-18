import Link from "next/link";
import { useTheme } from "next-themes";
import { type ReactNode } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { AvatarGroup } from "@/src/components/design-system/AvatarGroup/AvatarGroup";
import { Card } from "@/src/components/design-system/Card/Card";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { type AgentPath, topAgentPaths } from "../lib/agentPaths";
import { agentAvatarSrc } from "../marks/agentAvatars";

const MAX_PATHS = 7;
const MAX_AVATARS = 4;

/** The Top paths card: title, period and, once traces were read, how many were sampled. */
function PathsFrame({
  range,
  sampled,
  children,
}: {
  range: AbsoluteTimeRange;
  sampled?: { inspected: number; skipped: number };
  children: ReactNode;
}) {
  return (
    <section aria-label="Top paths">
      <Card>
        <div className="flex flex-col gap-0.5 border-b px-4 py-3">
          <h3 className="text-sm font-bold">Top paths</h3>
          <p className="text-muted-foreground text-xs">
            {formatDateRange(range.from, range.to)}
            {sampled &&
              " · " +
                sampled.inspected.toLocaleString() +
                (sampled.inspected === 1
                  ? " trace sampled"
                  : " traces sampled") +
                (sampled.skipped > 0
                  ? " · " + sampled.skipped + " skipped"
                  : "")}
          </p>
        </div>
        {children}
      </Card>
    </section>
  );
}

const GHOST_ROWS = [
  { dots: 3, strength: "" },
  { dots: 2, strength: "opacity-60" },
  { dots: 3, strength: "opacity-30" },
];

/** Faded stand-ins for path rows, and under them why there are none. */
function NoPaths({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 pt-3 pb-6">
      <div aria-hidden className="flex w-full flex-col">
        {GHOST_ROWS.map((row, index) => (
          <div
            key={index}
            className={"flex items-center gap-3 py-2.5 " + row.strength}
          >
            <span className="flex min-w-24 shrink-0">
              {Array.from({ length: row.dots }, (_, dot) => (
                <span
                  key={dot}
                  className="bg-background ring-background -mr-1.5 flex size-6 rounded-full ring-2"
                >
                  <span className="bg-muted-foreground/15 size-full rounded-full" />
                </span>
              ))}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="bg-muted-foreground/15 h-2 w-1/2 rounded-sm" />
              <span className="bg-muted-foreground/15 h-2 w-4/5 rounded-sm" />
            </span>
          </div>
        ))}
      </div>
      <p role="status" className="text-muted-foreground text-sm">
        {message}
      </p>
    </div>
  );
}

function PathsCard({
  projectId,
  range,
  inspected,
  skipped,
  paths,
  hrefOf,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  inspected: number;
  skipped: number;
  paths: AgentPath[];
  hrefOf: (agent: string) => string;
}) {
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  return (
    <PathsFrame range={range} sampled={{ inspected, skipped }}>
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
    </PathsFrame>
  );
}

/** The agents, with the agent sequences recent traces run through most beside them. */
export function AgentTopPaths({
  projectId,
  range,
  hrefOf,
  children,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  hrefOf: (agent: string) => string;
  /** The agents. */
  children: ReactNode;
}) {
  const query = useAgentRecentCalls(projectId, range);
  const traces = query.data?.traces ?? [];
  const paths = topAgentPaths(traces, MAX_PATHS);
  const failed =
    query.isError || (traces.length === 0 && !!query.data?.skippedTraceCount);
  const sampled = {
    inspected: query.data?.inspectedTraceCount ?? traces.length,
    skipped: query.data?.skippedTraceCount ?? 0,
  };
  function renderSidebar() {
    if (failed) {
      return (
        <PathsFrame range={range}>
          <NoPaths message="Couldn’t inspect recent traces." />
        </PathsFrame>
      );
    }
    if (query.isPending) {
      return (
        <SkeletonGroup>
          <div className="bg-skeleton h-96 rounded-lg" />
        </SkeletonGroup>
      );
    }
    if (paths.length === 0) {
      return (
        <PathsFrame range={range} sampled={sampled}>
          <NoPaths message="No paths in the sampled traces" />
        </PathsFrame>
      );
    }
    return (
      <PathsCard
        projectId={projectId}
        range={range}
        inspected={sampled.inspected}
        skipped={sampled.skipped}
        paths={paths}
        hrefOf={hrefOf}
      />
    );
  }
  return (
    <div className="@container">
      <div className="flex flex-col gap-3 @5xl:flex-row @5xl:items-start">
        <div className="min-w-0 flex-1">{children}</div>
        <div className="@5xl:w-96 @5xl:shrink-0">{renderSidebar()}</div>
      </div>
    </div>
  );
}
