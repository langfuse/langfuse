import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { Trace } from "@/src/features/traces/components/Trace";
import {
  type AnnotationQueueItem,
  type ScoreConfigDomain,
} from "@langfuse/shared";
import type { AnnotationCommentFlush } from "@/src/features/scores/types";
import { AnnotationDrawerSection } from "../shared/AnnotationDrawerSection";
import { AnnotationProcessingLayout } from "../shared/AnnotationProcessingLayout";
import { AppPlacements } from "@/src/features/apps/components/AppPlacements";

interface TraceAnnotationProcessorProps {
  item: AnnotationQueueItem & {
    parentTraceId?: string | null;
    lockedByUser: { name: string | null | undefined } | null;
  };
  data: any; // Trace data with observations and scores
  configs: ScoreConfigDomain[];
  projectId: string;
  commentFlushRef?: React.Ref<AnnotationCommentFlush>;
}

export const TraceAnnotationProcessor: React.FC<
  TraceAnnotationProcessorProps
> = ({ item, data, configs, projectId, commentFlushRef }) => {
  const { isV4 } = useReadPath();
  const traceId = item.parentTraceId ?? item.objectId;

  if (!data) return <div className="p-3">Loading...</div>;

  const leftPanel = (
    <Trace
      key={data.id}
      trace={data}
      scores={data.scores}
      corrections={data.corrections}
      projectId={data.projectId}
      observations={data.observations}
      context="annotation"
      header={{
        variant: "page",
        headerProps: { title: traceId, itemType: "TRACE" },
      }}
    />
  );

  const rightPanel = (
    <AnnotationDrawerSection
      item={item}
      isV4={isV4}
      scoreTarget={{
        type: "trace",
        traceId: traceId,
        observationId: item.parentTraceId ? item.objectId : undefined,
      }}
      scores={data?.scores ?? []}
      configs={configs}
      environment={data?.environment}
      commentFlushRef={commentFlushRef}
    />
  );

  return (
    <AnnotationProcessingLayout
      leftPanel={
        <>
          <AppPlacements
            projectId={projectId}
            target={{ surface: "annotation_queue", queueId: item.queueId }}
            resource={
              item.parentTraceId
                ? {
                    type: "observation",
                    id: item.objectId,
                    traceId: item.parentTraceId,
                  }
                : { type: "trace", id: item.objectId }
            }
          />
          {leftPanel}
        </>
      }
      rightPanel={rightPanel}
      projectId={projectId}
    />
  );
};
