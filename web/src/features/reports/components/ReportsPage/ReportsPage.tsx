import { useSession } from "next-auth/react";
import { isReportsEnabled } from "@/src/features/feature-flags/utils";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedReportsOverview } from "./components/ReportsOverview/ConnectedReportsOverview";

export default function ReportsPage() {
  const { data: session, status } = useSession();
  const projectId = useProjectIdFromURL();
  const hasReadAccess = useHasProjectAccess({
    projectId,
    scope: "reports:read",
  });
  if (status === "loading" || !projectId) {
    return <RouteParamsPendingFallback />;
  }
  if (!isReportsEnabled(session) || !hasReadAccess)
    return (
      <Page headerProps={{ title: "Reports" }}>
        <p>Reports unavailable.</p>
      </Page>
    );
  return (
    <Page
      headerProps={{
        title: "Reports",
        titleBadges: <FeatureReleaseStatus status="internal" />,
      }}
    >
      <ConnectedReportsOverview />
    </Page>
  );
}
