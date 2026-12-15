import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { useAgentVizSamples } from "../hooks/useAgentVizSamples";
import { AgentFanOutPanel } from "./fanout/AgentFanOutPanel";

/** How recent traces fan out through the project's agents. */
export function AgentCalls({
  projectId,
  range,
  hrefOf,
  highlight,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  hrefOf: (agent: string) => string;
  highlight: string | null;
}) {
  const query = useAgentRecentCalls(projectId, range);
  // Saved graphs stand in for the project's traces: `data=1`, `data=2`, ...
  const router = useRouter();
  const samples = useAgentVizSamples(typeof router.query.data === "string");
  const sample =
    typeof router.query.data === "string"
      ? (samples[Number(router.query.data) - 1] ?? null)
      : null;
  if (!sample && query.isPending) {
    return (
      <SkeletonGroup>
        <div className="bg-skeleton h-181 rounded-lg" />
      </SkeletonGroup>
    );
  }
  if (
    !sample &&
    (query.isError ||
      (query.data?.inspectedTraceCount === 0 &&
        query.data.skippedTraceCount > 0))
  ) {
    return (
      <div role="status" className="flex items-center gap-3 text-sm">
        Recent trace inspection failed.
        <Button
          text="Retry"
          variant="outline"
          size="sm"
          onClick={() => {
            query.refetch();
          }}
        />
      </div>
    );
  }
  return (
    <section aria-label="Agent calls">
      <AgentFanOutPanel
        projectId={projectId}
        evidence={query.data}
        traces={query.data?.traces ?? []}
        sample={sample}
        hrefOf={hrefOf}
        highlight={highlight}
      />
    </section>
  );
}
