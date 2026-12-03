import Page from "@/src/components/layouts/Page";
import { ErrorPage } from "@/src/components/ErrorPage";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { INTERNAL_FEATURE_FLAG } from "@/src/features/feature-flags/available-flags";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { ConnectedHaloAutomations } from "@/src/features/in-app-agent/components/ConnectedHaloAutomations/ConnectedHaloAutomations";

export default function HaloAutomationsPage() {
  const route = useReadyRouteParams(["projectId"]);
  const visible = useIsFeatureEnabled(INTERNAL_FEATURE_FLAG);
  if (!route.ready) return <RouteParamsPendingFallback />;
  if (!visible) {
    return (
      <ErrorPage title="Page not found" message="This page is unavailable." />
    );
  }
  const { projectId } = route.params;
  return (
    <Page
      withPadding
      headerProps={{ title: "Halo Automations", hideTitleRow: true }}
    >
      <ConnectedHaloAutomations key={projectId} projectId={projectId} />
    </Page>
  );
}
