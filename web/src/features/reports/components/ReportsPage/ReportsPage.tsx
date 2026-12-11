import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedReportTable } from "./components/ConnectedReportTable/ConnectedReportTable";

export default function ReportsPage() {
  const internal = useInternalFeaturesEnabled();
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
