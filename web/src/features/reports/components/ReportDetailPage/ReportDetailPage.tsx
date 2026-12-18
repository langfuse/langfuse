import { useSession } from "next-auth/react";
import { isReportsEnabled } from "@/src/features/feature-flags/utils";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useRouter } from "next/router";
import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { ConnectedReportReader } from "./components/ReportReader/ConnectedReportReader";
import { ReportDocumentIdSchema, ReportVersionSchema } from "../../schema";

export default function ReportDetailPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const route = useReadyRouteParams(["projectId", "reportId"]);
  const { readPath } = useReadPath();
  const hasReadAccess = useHasProjectAccess({
    projectId: route.ready ? route.params.projectId : undefined,
    scope: "reports:read",
  });
  if (
    status === "loading" ||
    !router.isReady ||
    !route.ready ||
    readPath === "unknown"
  ) {
    return <RouteParamsPendingFallback />;
  }
  if (!isReportsEnabled(session) || !hasReadAccess)
    return (
      <Page headerProps={{ title: "Reports" }}>
        <p>Reports unavailable.</p>
      </Page>
    );
  const { projectId, reportId } = route.params;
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
    !ReportDocumentIdSchema.safeParse(reportId).success ||
    (documentPath !== undefined &&
      !ReportDocumentIdSchema.safeParse(documentId).success) ||
    (revision !== undefined &&
      !ReportVersionSchema.safeParse(parsedRevision).success)
  ) {
    return (
      <Page
        headerProps={{
          title: "Report",
          titleBadges: <FeatureReleaseStatus status="internal" />,
        }}
      >
        <p>Report or document unavailable.</p>
      </Page>
    );
  }
  return (
    <ConnectedReportReader
      key={`${projectId}:${reportId}`}
      projectId={projectId}
      reportId={reportId}
      documentId={documentId}
      revision={parsedRevision}
      readPath={readPath}
    />
  );
}
