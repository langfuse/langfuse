import { useRouter } from "next/router";
import Page from "@/src/components/layouts/Page";
import { ErrorPage } from "@/src/components/ErrorPage";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { INTERNAL_FEATURE_FLAG } from "@/src/features/feature-flags/available-flags";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { ConnectedHaloAutomationEditor } from "@/src/features/in-app-agent/components/ConnectedHaloAutomations/components/ConnectedHaloAutomationEditor/ConnectedHaloAutomationEditor";

export default function NewHaloAutomationPage() {
  const router = useRouter();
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
      headerProps={{
        title: "Create Halo automation",
        breadcrumb: [
          {
            name: "Halo Automations",
            href: `/project/${projectId}/halo-automations`,
          },
        ],
      }}
    >
      <ConnectedHaloAutomationEditor
        key={projectId}
        projectId={projectId}
        onClose={() => {
          void router.push(`/project/${projectId}/halo-automations`);
        }}
      />
    </Page>
  );
}
