import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { TablePeekViewObservationDetail } from "@/src/components/table/peek/TablePeekViewObservationDetail";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { useAgentVizSamples } from "../hooks/useAgentVizSamples";
import { AgentFanOutPanel } from "./fanout/AgentFanOutPanel";

/** How recent traces fan out through the project's agents. */
export function AgentCalls({
  projectId,
  range,
  hrefOf,
  highlight,
  fill = false,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  hrefOf: (agent: string) => string;
  highlight: string | null;
  /** Stretches the chart's card to the height of a sized parent. */
  fill?: boolean;
}) {
  const query = useAgentRecentCalls(projectId, range);
  const peek = usePeekNavigation({
    tableName: "agents-fan-out",
    isV4: true,
    queryParams: ["observation", "display", "timestamp", "traceId"],
    paramsToMirrorPeekValue: ["observation"],
    expandConfig: {
      basePath: "/project/" + projectId + "/traces",
      pathParam: "traceId",
    },
  });
  const calls = query.data?.calls ?? [];
  // A band between two agents opens one of its traces in the peek view.
  const openTraceOf = (target: string, source: string) => {
    const example = calls.find(
      (call) => call.from === source && call.to === target,
    )?.examples[0];
    if (!example) return null;
    return () => {
      peek.openPeek(example.observationId, undefined, {
        queryParams: {
          traceId: example.traceId,
          timestamp: new Date(example.startTime).toISOString(),
        },
      });
    };
  };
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
    <section
      aria-label="Agent calls"
      className={fill ? "flex min-h-0 flex-1 flex-col" : undefined}
    >
      <AgentFanOutPanel
        fill={fill}
        projectId={projectId}
        range={range}
        skipped={query.data?.skippedTraceCount ?? 0}
        traces={query.data?.traces ?? []}
        sample={sample}
        hrefOf={hrefOf}
        openTraceOf={openTraceOf}
        highlight={highlight}
      />
      <TablePeekViewObservationDetail
        {...peek}
        itemType="TRACE"
        projectId={projectId}
      />
    </section>
  );
}
