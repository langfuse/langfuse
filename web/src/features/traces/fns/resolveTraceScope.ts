import { type TraceProps } from "../components/Trace";

export function resolveTraceScope({
  sessionTimelineEnabled,
  isV4,
  isProjectMember,
  sessionId,
  aggregation,
  context,
}: {
  sessionTimelineEnabled: boolean;
  isV4: boolean;
  isProjectMember: boolean;
  sessionId: string | null | undefined;
  aggregation: string | readonly string[] | null | undefined;
  context: TraceProps["context"];
}) {
  const showScopeToggle = sessionTimelineEnabled && isV4;
  const canSelectSession =
    showScopeToggle &&
    isProjectMember &&
    !!sessionId &&
    context !== "annotation";

  return {
    showScopeToggle,
    canSelectSession,
    isSessionScope: canSelectSession && aggregation === "session",
  };
}
