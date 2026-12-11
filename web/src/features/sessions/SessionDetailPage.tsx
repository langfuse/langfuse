import { SessionPage } from "@/src/features/sessions/SessionPages";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { ConnectedSessionDetailPage } from "./ConnectedSessionDetailPage/ConnectedSessionDetailPage";

export default function SessionDetailPage() {
  const route = useReadyRouteParams(["projectId", "sessionId"]);
  const { isV4 } = useReadPath();

  if (!route.ready) return <RouteParamsPendingFallback />;

  const { projectId, sessionId } = route.params;

  return isV4 ? (
    <ConnectedSessionDetailPage projectId={projectId} sessionId={sessionId} />
  ) : (
    <SessionPage sessionId={sessionId} projectId={projectId} />
  );
}
