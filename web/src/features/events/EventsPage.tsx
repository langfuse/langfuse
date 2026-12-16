import React from "react";
import { useRouter } from "next/router";
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import Page from "@/src/components/layouts/Page";
import { TracesOnboarding } from "@/src/components/onboarding/TracesOnboarding";
import {
  getTracingTabs,
  TRACING_TABS,
} from "@/src/features/navigation/utils/tracing-tabs";
import { useTracingPageView } from "@/src/features/traces/hooks/useTracingPageView";
import { ConnectedFirstTraceNextStep } from "@/src/features/onboarding/tracingSetup/components/ConnectedFirstTraceNextStep/ConnectedFirstTraceNextStep";
import { FirstTraceBadge } from "@/src/features/onboarding/tracingSetup/components/FirstTraceBadge/FirstTraceBadge";
import { useFirstTraceReceived } from "@/src/features/onboarding/tracingSetup/hooks/useFirstTraceReceived";

export default function EventsPage() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const view = useTracingPageView(projectId, "events");
  const { isFirstTraceReceived, isNextStepOffered } = useFirstTraceReceived(
    projectId,
    view === "table",
  );

  return (
    <Page
      headerProps={{
        title: "Tracing - Events Table (New)",
        divider: false,
        titleBadges: isFirstTraceReceived ? <FirstTraceBadge /> : undefined,
        actionButtonsRight: isNextStepOffered ? (
          <ConnectedFirstTraceNextStep projectId={projectId} />
        ) : undefined,
        help: {
          description:
            "An observation captures a single function call in an application. This view uses the new ClickHouse events table.",
          href: "https://langfuse.com/docs/observability/data-model",
        },
        tabsProps: {
          tabs: getTracingTabs(projectId),
          activeTab: TRACING_TABS.OBSERVATIONS,
        },
      }}
      scrollable={view !== "table"}
    >
      {view !== "table" && (
        <TracesOnboarding projectId={projectId} pageName="events" view={view} />
      )}
      {view === "table" && (
        <ObservationsEventsTable
          projectId={projectId}
          showControlsInPageHeader
          errorMessage="Couldn't load events"
        />
      )}
    </Page>
  );
}
