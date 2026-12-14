import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { TableReveal } from "@/src/features/onboarding/featureState/components/TableReveal/TableReveal";
import { ConnectedFeatureEmptyState } from "@/src/features/onboarding/featureState/ConnectedFeatureEmptyState";
import { FEATURE_ENTRIES } from "@/src/features/onboarding/featureState/constants/featureEntries";
import { resolveFeatureState } from "@/src/features/onboarding/featureState/fns/resolveFeatureState";
import { useFeatureFacts } from "@/src/features/onboarding/featureState/hooks/useFeatureFacts";
import { UsersTable } from "@/src/features/users/UsersTable";

export default function UsersPage() {
  const route = useReadyRouteParams(["projectId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return <UsersPageContent projectId={route.params.projectId} />;
}

function UsersPageContent({ projectId }: { projectId: string }) {
  const { isV4 } = useReadPath();

  const { facts, retry } = useFeatureFacts("users", projectId);
  const state = resolveFeatureState(FEATURE_ENTRIES.users, facts);
  // The table loads while the checks answer, hidden; only an answer shows the empty state.
  const isTableMounted = state.name === "loading" || state.name === "ready";

  return (
    <Page
      headerProps={{
        title: "Users",
        divider: false,
        help: {
          description: (
            <>
              Attribute data in Langfuse to a user by adding a userId to your
              traces. See{" "}
              <a
                href="https://langfuse.com/docs/observability/features/users"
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
          href: "https://langfuse.com/docs/observability/features/users",
        },
      }}
      scrollable={!isTableMounted}
    >
      {isTableMounted && (
        <TableReveal key={projectId} isAnswered={state.name === "ready"}>
          {(isShown) => (
            <UsersTable isV4={isV4} showControlsInPageHeader={isShown} />
          )}
        </TableReveal>
      )}
      {!isTableMounted && (
        <ConnectedFeatureEmptyState
          feature="users"
          projectId={projectId}
          state={state}
          onRetry={retry}
        />
      )}
    </Page>
  );
}
