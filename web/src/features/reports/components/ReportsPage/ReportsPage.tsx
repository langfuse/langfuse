import { useSession } from "next-auth/react";
import { isReportsEnabled } from "@/src/features/feature-flags/utils";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedReportTable } from "./components/ConnectedReportTable/ConnectedReportTable";

export default function ReportsPage() {
  const { data: session, status } = useSession();
  if (status === "loading") return <RouteParamsPendingFallback />;
  if (!isReportsEnabled(session))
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
      <ConnectedReportTable />
    </Page>
  );
}
