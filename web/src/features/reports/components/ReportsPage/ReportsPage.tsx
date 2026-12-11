import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedReportTable } from "./components/ConnectedReportTable/ConnectedReportTable";

export default function ReportsPage() {
  const internal = useIsFeatureEnabled("internalFeatures");
  if (!internal)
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
