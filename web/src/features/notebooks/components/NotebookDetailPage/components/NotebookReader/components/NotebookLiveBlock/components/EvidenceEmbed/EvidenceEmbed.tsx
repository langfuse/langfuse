import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { type NotebookBlock } from "@/src/features/notebooks/schema";
import {
  SessionEventsWorkspace,
  SessionPage,
} from "@/src/features/sessions/SessionPages";
import { Trace } from "@/src/features/traces/components/Trace";
import { TraceDetailBody } from "@/src/features/traces/components/TraceDetailBody";
import { useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";

function TraceEmbed({
  projectId,
  traceId,
}: {
  projectId: string;
  traceId: string;
}) {
  const trace = useTraceDetailData({ projectId, traceId });
  if (!trace.isLoading && (!trace.data || trace.isError)) {
    return <p>Trace unavailable.</p>;
  }
  return (
    <TraceDetailBody
      trace={trace.data}
      context="peek"
      truncatedAtObservations={trace.truncatedAtObservations}
      isPlaceholderData={trace.isPlaceholderData}
      header={{
        variant: "page",
        headerProps: { title: trace.data?.name ?? traceId, itemType: "TRACE" },
      }}
    />
  );
}

function SessionEmbed({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId: string;
}) {
  const { readPath } = useReadPath();
  const unified = useIsFeatureEnabled("unifiedTraceSessionView", { projectId });
  if (readPath === "unknown") return <p>Loading session…</p>;
  if (readPath === "v3")
    return (
      <SessionPage
        projectId={projectId}
        sessionId={sessionId}
        pageLayout={EmbeddedSessionLayout}
      />
    );
  if (!unified)
    return (
      <SessionEventsWorkspace projectId={projectId} sessionId={sessionId} />
    );
  return (
    <Trace.Session
      projectId={projectId}
      sessionId={sessionId}
      context="peek"
      header={{
        variant: "page",
        headerProps: { title: sessionId, itemType: "SESSION" },
      }}
    />
  );
}

function EmbeddedSessionLayout({ children }: { children?: ReactNode }) {
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>;
}

export function EvidenceEmbed({
  projectId,
  target,
}: {
  projectId: string;
  target: Extract<NotebookBlock, { schema: "embed@1" }>["props"]["target"];
}) {
  const key = JSON.stringify([projectId, target.id]);
  return (
    <div className="ph-no-capture flex h-[36rem] min-w-0 overflow-hidden rounded-lg border">
      {target.kind === "trace" ? (
        <TraceEmbed key={key} projectId={projectId} traceId={target.id} />
      ) : (
        <SessionEmbed key={key} projectId={projectId} sessionId={target.id} />
      )}
    </div>
  );
}
import { type ReactNode } from "react";
