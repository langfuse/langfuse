import { useRouter } from "next/router";
import { SessionTracePeek } from "@/src/features/traces/components/SessionTracePeek/SessionTracePeek";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { type ReportBlock } from "@/src/features/reports/schema";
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
      <ReportSessionWorkspace projectId={projectId} sessionId={sessionId} />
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

function ReportSessionWorkspace({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId: string;
}) {
  const router = useRouter();
  const { reportPeekSession, sessionPeek, ...query } = router.query;
  const search =
    reportPeekSession === sessionId && typeof sessionPeek === "string"
      ? sessionPeek
      : undefined;
  const params = new URLSearchParams(search);
  const traceId = params.get("peek");

  return (
    <SessionEventsWorkspace
      projectId={projectId}
      sessionId={sessionId}
      navigation={{
        activeView: "trace",
        activePeek: traceId
          ? { traceId, observationId: params.get("observation") ?? undefined }
          : undefined,
        onViewChange: () => {},
        onOpenTrace: (id, row) => {
          const next = new URLSearchParams({ peek: id, aggregation: "trace" });
          if (row.observationId) next.set("observation", row.observationId);
          void router.push(
            {
              pathname: router.pathname,
              query: {
                ...query,
                reportPeekSession: sessionId,
                sessionPeek: next.toString(),
              },
            },
            undefined,
            { shallow: true, scroll: false },
          );
        },
      }}
      renderTracePeek={(entries) =>
        search && (
          <SessionTracePeek
            projectId={projectId}
            search={search}
            traceEntries={entries}
            onClose={() => {
              void router.replace(
                { pathname: router.pathname, query },
                undefined,
                { shallow: true, scroll: false },
              );
            }}
          />
        )
      }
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
  target: Extract<ReportBlock, { schema: "embed@1" }>["props"]["target"];
}) {
  const key = JSON.stringify([projectId, target.id]);
  return (
    <div className="ph-no-capture flex h-[36rem] min-w-0 overflow-hidden">
      {target.kind === "trace" ? (
        <TraceEmbed key={key} projectId={projectId} traceId={target.id} />
      ) : (
        <SessionEmbed key={key} projectId={projectId} sessionId={target.id} />
      )}
    </div>
  );
}
import { type ReactNode } from "react";
