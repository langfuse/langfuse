import SessionsTable from "@/src/features/sessions/SessionsTable";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { TableReveal } from "@/src/features/onboarding/featureState/components/TableReveal/TableReveal";
import { ConnectedFeatureEmptyState } from "@/src/features/onboarding/featureState/ConnectedFeatureEmptyState";
import { FEATURE_ENTRIES } from "@/src/features/onboarding/featureState/constants/featureEntries";
import { resolveFeatureState } from "@/src/features/onboarding/featureState/fns/resolveFeatureState";
import { useFeatureFacts } from "@/src/features/onboarding/featureState/hooks/useFeatureFacts";

export default function SessionsPage() {
  const route = useReadyRouteParams(["projectId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return <SessionsPageContent projectId={route.params.projectId} />;
}

function SessionsPageContent({ projectId }: { projectId: string }) {
  const { isV4 } = useReadPath();

  const { facts, retry } = useFeatureFacts("sessions", projectId);
  const state = resolveFeatureState(FEATURE_ENTRIES.sessions, facts);
  // The table loads while the checks answer, hidden; only an answer shows the empty state.
  const isTableMounted = state.name === "loading" || state.name === "ready";

  return (
    <Page
      headerProps={{
        title: "Sessions",
        divider: false,
        help: {
          description: (
            <>
              A session is a collection of related traces, such as a
              conversation or thread. To begin, add a sessionId to the trace.
              See{" "}
              <a
                href="https://langfuse.com/docs/observability/features/sessions"
                target="_blank"
                rel="noopener noreferrer"
                className="decoration-primary/30 hover:decoration-primary underline"
                onClick={(e) => e.stopPropagation()}
              >
                docs
              </a>{" "}
              to learn more.
            </>
          ),
          href: "https://langfuse.com/docs/observability/features/sessions",
        },
      }}
      scrollable={!isTableMounted}
    >
      {isTableMounted && (
        <TableReveal key={projectId} isAnswered={state.name === "ready"}>
          {(isShown) => (
            <SessionsTable
              projectId={projectId}
              isV4={isV4}
              showControlsInPageHeader={isShown}
              isPeekHeld={!isShown}
            />
          )}
        </TableReveal>
      )}
      {!isTableMounted && (
        <ConnectedFeatureEmptyState
          feature="sessions"
          projectId={projectId}
          state={state}
          onRetry={retry}
        />
      )}
    </Page>
  );
}
