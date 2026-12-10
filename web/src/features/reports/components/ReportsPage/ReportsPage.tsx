import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedReportTable } from "./components/ConnectedReportTable/ConnectedReportTable";

export default function ReportsPage() {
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
