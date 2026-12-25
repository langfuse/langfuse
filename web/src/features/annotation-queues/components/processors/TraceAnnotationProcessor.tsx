import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { type RootIOStatus } from "@/src/features/events/hooks/useEventsTraceData";
import { Trace } from "@/src/features/traces/components/Trace";
import {
  type AnnotationQueueItem,
  type ScoreConfigDomain,
} from "@langfuse/shared";
import type { AnnotationCommentFlush } from "@/src/features/scores/types";
import { AnnotationDrawerSection } from "../shared/AnnotationDrawerSection";
import { AnnotationProcessingLayout } from "../shared/AnnotationProcessingLayout";

interface TraceAnnotationProcessorProps {
  item: AnnotationQueueItem & {
    parentTraceId?: string | null;
    lockedByUser: { name: string | null | undefined } | null;
  };
  data: any; // Trace data with observations and scores
  rootIOStatus?: RootIOStatus;
  configs: ScoreConfigDomain[];
  projectId: string;
  commentFlushRef?: React.Ref<AnnotationCommentFlush>;
}

export const TraceAnnotationProcessor: React.FC<
  TraceAnnotationProcessorProps
> = ({ item, data, rootIOStatus, configs, projectId, commentFlushRef }) => {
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
      rootIOStatus={rootIOStatus}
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
      leftPanel={leftPanel}
      rightPanel={rightPanel}
      projectId={projectId}
    />
  );
};
