import { useRouter } from "next/router";
import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { ConnectedNotebookReader } from "./components/NotebookReader/ConnectedNotebookReader";
import { notebookDocumentId, notebookVersion } from "../../schema";

export default function NotebookDetailPage() {
  const router = useRouter();
  const route = useReadyRouteParams(["projectId", "notebookId"]);
  const { readPath } = useReadPath();
  if (!router.isReady || !route.ready || readPath === "unknown") {
    return <RouteParamsPendingFallback />;
  }
  const { projectId, notebookId } = route.params;
  const { documentPath, revision } = router.query;
  const documentId =
    Array.isArray(documentPath) && documentPath.length === 1
      ? documentPath[0]
      : undefined;
  const parsedRevision =
    typeof revision === "string" && /^[1-9]\d*$/.test(revision)
      ? Number(revision)
      : undefined;
  if (
    !notebookDocumentId.safeParse(notebookId).success ||
    (documentPath !== undefined &&
      !notebookDocumentId.safeParse(documentId).success) ||
    (revision !== undefined &&
      !notebookVersion.safeParse(parsedRevision).success)
  ) {
    return (
      <Page
        headerProps={{
          title: "Notebook",
          titleBadges: <FeatureReleaseStatus status="internal" />,
        }}
      >
        <p>Notebook or document unavailable.</p>
      </Page>
    );
  }
  return (
    <ConnectedNotebookReader
      key={`${projectId}:${notebookId}`}
      projectId={projectId}
      notebookId={notebookId}
      documentId={documentId}
      revision={parsedRevision}
      readPath={readPath}
    />
  );
}
