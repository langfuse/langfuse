import { useRouter } from "next/router";
import { type ComponentProps, useMemo } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { api } from "@/src/utils/api";
import { ConnectedReportBlock } from "./components/ReportBlock/ConnectedReportBlock";
import { ConnectedReportEntityPeek } from "./components/ConnectedReportEntityPeek/ConnectedReportEntityPeek";
import { useReportReader } from "./hooks/useReportReader";
import {
  REPORT_PEEK_STRIP_PARAMS,
  useReportEntityPeek,
} from "./hooks/useReportEntityPeek";
import { ReportReader } from "./ReportReader";
import { extractDocumentEntityRefs } from "./fns/extractDocumentEntityRefs";
import { reportSearch } from "../../../../fns/reportSearch";
import { withReportSearch } from "../../../../fns/withReportSearch";

export function ConnectedReportReader({
  projectId,
  reportId,
  documentId,
  revision,
  readPath,
}: {
  projectId: string;
  reportId: string;
  documentId?: string;
  revision?: number;
  readPath: ResolvedReadPath;
}) {
  const { asPath } = useRouter();
  const rawSearch = new URLSearchParams(reportSearch(asPath));
  for (const param of REPORT_PEEK_STRIP_PARAMS) {
    rawSearch.delete(param);
  }
  const search = rawSearch.toString();
  const ref = { projectId, reportId };
  const origin =
    typeof window !== "undefined" ? window.location.origin : undefined;
  const linkContext = { projectId, reportId, origin };
  const { view, history } = useReportReader(ref, documentId, revision);
  const reportsPath = `/project/${encodeURIComponent(projectId)}/reports`;
  const reportPath = `${reportsPath}/${encodeURIComponent(reportId)}`;
  const listSearch = new URLSearchParams(search);
  listSearch.delete("revision");

  const peek = useReportEntityPeek({
    projectId,
    isV4: readPath === "v4",
  });

  const state = ((): ComponentProps<typeof ReportReader>["state"] => {
    if (view.isPending) return { type: "loading" };
    const report = view.data;
    if (!report) return { type: "unavailable" };
    const document = view.isPlaceholderData ? undefined : report.document;
    return {
      type: "ready",
      report,
      refreshFailed: view.isRefetchError,
      history: history.data ?? [],
      pendingDocumentId: view.isPlaceholderData ? documentId : undefined,
      documentLoading: view.isPlaceholderData,
      document: document && {
        id: document.documentId,
        title: document.title,
        jsonl: document.jsonl,
      },
    };
  })();

  const activeJsonl =
    state.type === "ready" ? state.document?.jsonl : undefined;
  const entityRefs = useMemo(
    () =>
      activeJsonl
        ? extractDocumentEntityRefs(activeJsonl, {
            projectId,
            reportId,
            origin,
          })
        : { traceIds: [], observations: [], skillRefs: [] },
    [activeJsonl, projectId, reportId, origin],
  );
  const hasEntityRefs =
    entityRefs.traceIds.length > 0 ||
    entityRefs.observations.length > 0 ||
    entityRefs.skillRefs.length > 0;
  const resolvedEntities = api.reports.resolveEntityLinks.useQuery(
    {
      projectId,
      readPath,
      traceIds: entityRefs.traceIds,
      observations: entityRefs.observations,
      skillRefs: entityRefs.skillRefs,
    },
    {
      enabled: hasEntityRefs,
      staleTime: 60_000,
    },
  );

  return (
    <>
      <ReportReader
        reportsPath={withReportSearch(reportsPath, listSearch.toString())}
        search={search}
        reportPath={reportPath}
        revision={revision}
        linkContext={linkContext}
        resolvedEntities={resolvedEntities.data}
        onPeekEntity={peek.openPeekEntity}
        state={state}
        renderBlock={(block) =>
          state.type === "ready" && state.document ? (
            <ConnectedReportBlock
              block={block}
              snapshot={{
                ...ref,
                documentId: state.document.id,
                revision,
                expectedRevision: state.report.number,
                readPath,
              }}
            />
          ) : null
        }
      />
      {peek.peekType && (
        <ConnectedReportEntityPeek
          projectId={projectId}
          peekType={peek.peekType}
          closePeek={peek.closePeek}
          expandPeek={peek.expandPeek}
          tableName={peek.tableName}
          isV4={peek.isV4}
        />
      )}
    </>
  );
}
