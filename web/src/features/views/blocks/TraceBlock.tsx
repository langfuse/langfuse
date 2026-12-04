import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { TraceDetailBody } from "@/src/features/traces/components/TraceDetailBody";
import { useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import {
  resolveTemplate,
  templateReady,
} from "@/src/features/views/data/template";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockFrame } from "@/src/features/views/blocks/BlockFrame";

function TraceDetail({
  projectId,
  traceId,
}: {
  projectId: string;
  traceId: string;
}) {
  const trace = useTraceDetailData({ projectId, traceId });
  return (
    <div className="h-full min-h-0 overflow-hidden rounded-md border">
      <TraceDetailBody
        trace={trace.data}
        context="peek"
        truncatedAtObservations={trace.truncatedAtObservations}
        isPlaceholderData={trace.isPlaceholderData}
        header={{
          variant: "page",
          headerProps: {
            title: trace.data?.name ?? traceId,
            itemType: "TRACE",
          },
        }}
      />
    </div>
  );
}

/** The Langfuse trace view — tree, timeline, agent graph, and messages. */
export function TraceBlock({
  block,
  actions,
}: {
  block: Extract<ViewBlock, { kind: "trace" }>;
  actions?: DataCardActions;
}) {
  const { projectId, params } = useViewRuntime();
  const ready =
    block.traceId.trim() !== "" && templateReady(block.traceId, params);
  return (
    <BlockFrame title={block.title} actions={actions} scroll={false}>
      {ready ? (
        <TraceDetail
          key={resolveTemplate(block.traceId, params)}
          projectId={projectId}
          traceId={resolveTemplate(block.traceId, params)}
        />
      ) : (
        <BlockFrame.Status status="waiting" />
      )}
    </BlockFrame>
  );
}
