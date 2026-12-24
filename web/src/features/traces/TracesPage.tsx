import { useRouter } from "next/router";
import TracesTable from "@/src/features/traces/TracesTable";
import Page from "@/src/components/layouts/Page";
import { api } from "@/src/utils/api";
import { TracesOnboarding } from "@/src/components/onboarding/TracesOnboarding";
import {
  getTracingTabs,
  TRACING_TABS,
} from "@/src/features/navigation/utils/tracing-tabs";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import { useQueryProject } from "@/src/features/projects/hooks";
import { tracingPageView } from "@/src/features/traces/fns/tracingPageView";
import { ConnectedFirstTraceNextStep } from "@/src/features/onboarding/tracingSetup/components/ConnectedFirstTraceNextStep/ConnectedFirstTraceNextStep";
import { FirstTraceBadge } from "@/src/features/onboarding/tracingSetup/components/FirstTraceBadge/FirstTraceBadge";
import { useFirstTraceReceived } from "@/src/features/onboarding/tracingSetup/hooks/useFirstTraceReceived";
import { V4MigrationDelayBadge } from "@/src/features/v4-migration/V4MigrationDelayBadge";
import { useAgentFilterSelection } from "@/src/features/agents/hooks/useAgentFilterSelection";

export default function TracesPage() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const { isV4, isResolved } = useReadPath();
  const { project } = useQueryProject();
  const { agentScope, setAgentScope } = useAgentFilterSelection(projectId);

  // Check if the user has tracing configured
  // Skip polling entirely if the project flag is already set in the session
  const { data: hasTracingConfigured, isPending } =
    api.traces.hasTracingConfigured.useQuery(
      { projectId },
      {
        enabled: !!projectId,
        trpc: {
          context: {
            skipBatch: true,
          },
        },
        refetchInterval: project?.hasTraces ? false : 10_000,
        initialData: project?.hasTraces ? true : undefined,
        staleTime: project?.hasTraces ? Infinity : 0,
      },
    );

  const view = tracingPageView({ isPending, hasTracingConfigured });
  const { isFirstTraceReceived, isNextStepOffered } = useFirstTraceReceived(
    projectId,
    view === "table",
  );

  if (view !== "table") {
    return (
      <Page
        headerProps={{
          title: "Tracing",
          divider: false,
          help: {
            description:
              "A trace represents a single function/api invocation. Traces contain observations. See [docs](https://langfuse.com/docs/observability/data-model) to learn more.",
            href: "https://langfuse.com/docs/observability/data-model",
          },
        }}
        scrollable
      >
        {view === "onboarding" && (
          <TracesOnboarding projectId={projectId} pageName="traces" />
        )}
      </Page>
    );
  }

  return (
    <Page
      headerProps={{
        title: "Tracing",
        divider: false,
        titleBadges: (
          <>
            <V4MigrationDelayBadge page="traces" />
            {isFirstTraceReceived ? <FirstTraceBadge /> : null}
          </>
        ),
        actionButtonsRight: isNextStepOffered ? (
          <ConnectedFirstTraceNextStep projectId={projectId} />
        ) : undefined,
        help: {
          description: (
            <>
              A trace represents a single function/api invocation. Traces
              contain observations. See{" "}
              <a
                href="https://langfuse.com/docs/observability/data-model"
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
          href: "https://langfuse.com/docs/observability/data-model",
        },
        tabsProps:
          isV4 || !isResolved
            ? undefined
            : {
                tabs: getTracingTabs(projectId),
                activeTab: TRACING_TABS.TRACES,
              },
      }}
    >
      {/* Wait for the beta flag before mounting either table. Otherwise the
          legacy table can briefly mount, restore a v3 saved view, and
          promote its viewId into the URL before the correct mode
          resolves. */}
      {isResolved && isV4 && (
        <ObservationsEventsTable
          projectId={projectId}
          agentScope={agentScope}
          onAgentScopeChange={setAgentScope}
          showControlsInPageHeader
          enableAppRootDefault
          showAllEnvironments={router.query.showAllEnvironments === "true"}
          errorMessage="Couldn't load traces"
        />
      )}
      {isResolved && !isV4 && (
        <TracesTable projectId={projectId} showControlsInPageHeader />
      )}
    </Page>
  );
}
