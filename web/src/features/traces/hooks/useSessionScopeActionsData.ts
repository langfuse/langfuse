import { SESSION_DETAIL_QUERY_META } from "@/src/features/sessions/hooks/useSessionDetailData";
import { api } from "@/src/utils/api";

export function useSessionScopeActionsData({
  projectId,
  sessionId,
  enabled,
}: {
  projectId: string;
  sessionId: string;
  enabled: boolean;
}) {
  return api.sessions.byIdWithScoresFromEvents.useQuery(
    { projectId, sessionId },
    { enabled, meta: SESSION_DETAIL_QUERY_META },
  );
}
