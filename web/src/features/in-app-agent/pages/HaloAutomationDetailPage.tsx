import Page from "@/src/components/layouts/Page";
import { ErrorPage } from "@/src/components/ErrorPage";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { INTERNAL_FEATURE_FLAG } from "@/src/features/feature-flags/available-flags";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { ConnectedHaloAutomationDetail } from "@/src/features/in-app-agent/components/ConnectedHaloAutomations/components/ConnectedHaloAutomationDetail/ConnectedHaloAutomationDetail";

export default function HaloAutomationDetailPage() {
  const route = useReadyRouteParams(["projectId", "automationId"]);
  const visible = useIsFeatureEnabled(INTERNAL_FEATURE_FLAG);
  if (!route.ready) return <RouteParamsPendingFallback />;
  if (!visible) {
    return (
      <ErrorPage title="Page not found" message="This page is unavailable." />
    );
  }
  const { projectId, automationId } = route.params;
  return (
    <Page
      withPadding
      headerProps={{
        title: "Halo Automation",
        breadcrumb: [
          {
            name: "Halo Automations",
            href: `/project/${projectId}/halo-automations`,
          },
        ],
      }}
    >
      <ConnectedHaloAutomationDetail
        key={JSON.stringify([projectId, automationId])}
        projectId={projectId}
        automationId={automationId}
      />
    </Page>
  );
}
