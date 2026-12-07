import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedNotebookTable } from "./components/ConnectedNotebookTable/ConnectedNotebookTable";

export default function NotebooksPage() {
  return (
    <Page
      headerProps={{
        title: "Notebooks",
        titleBadges: <FeatureReleaseStatus status="internal" />,
      }}
    >
      <ConnectedNotebookTable />
    </Page>
  );
}
