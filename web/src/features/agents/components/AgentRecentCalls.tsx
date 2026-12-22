import { useState } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { ArrowRight } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { AgentCardAction } from "./AgentCardAction";
import { AgentSampleStatus } from "./AgentSampleStatus";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { agentHref } from "../lib/agentLinks";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { TablePeekViewObservationDetail } from "@/src/components/table/peek/TablePeekViewObservationDetail";

export function AgentRecentCalls({
  projectId,
  range,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
}) {
  const peek = usePeekNavigation({
    tableName: "agents-recent-calls",
    isV4: true,
    queryParams: ["observation", "display", "timestamp", "traceId"],
    paramsToMirrorPeekValue: ["observation"],
    expandConfig: {
      basePath: "/project/" + projectId + "/traces",
      pathParam: "traceId",
    },
  });
  const query = useAgentRecentCalls(projectId, range);
  const [selected, setSelected] = useState<string | null>(null);
  const call = query.data?.calls.find(
    (candidate) => JSON.stringify([candidate.from, candidate.to]) === selected,
  );
  return (
    <div className="mt-3 flex flex-col gap-3">
      <AgentSampleStatus sample={query} />
      {query.data && (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {query.data.calls.map((edge) => (
              <div
                className="ph-no-capture"
                key={JSON.stringify([edge.from, edge.to])}
              >
                <Card>
                  <AgentCardAction
                    label={
                      edge.from +
                      " calls " +
                      edge.to +
                      " · " +
                      edge.count +
                      " calls"
                    }
                    onClick={() =>
                      setSelected(JSON.stringify([edge.from, edge.to]))
                    }
                  >
                    <span className="min-w-0 flex-1 truncate" title={edge.from}>
                      {edge.from}
                    </span>
                    <ArrowRight color="default" aria-hidden />
                    <span className="min-w-0 flex-1 truncate" title={edge.to}>
                      {edge.to}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {edge.count}
                    </span>
                  </AgentCardAction>
                </Card>
              </div>
            ))}
          </div>
          {call && (
            <Card>
              <div className="ph-no-capture flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm font-bold">
                    {call.from} → {call.to}
                  </h3>
                  <Button
                    text="Open agent"
                    href={agentHref(projectId, call.to, range)}
                    variant="ghost"
                    size="sm"
                  />
                </div>
                <ul className="flex flex-col gap-2">
                  {call.examples.map((example) => (
                    <li key={example.traceId + example.observationId}>
                      <Button
                        text={
                          "Open child run · " +
                          new Date(example.startTime).toLocaleString()
                        }
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          peek.openPeek(example.observationId, undefined, {
                            queryParams: {
                              traceId: example.traceId,
                              timestamp: new Date(
                                example.startTime,
                              ).toISOString(),
                            },
                          });
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
        </>
      )}
      <TablePeekViewObservationDetail
        {...peek}
        itemType="TRACE"
        projectId={projectId}
      />
    </div>
  );
}
