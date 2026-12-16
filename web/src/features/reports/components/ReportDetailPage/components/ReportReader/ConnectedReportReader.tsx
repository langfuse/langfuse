import { useRouter } from "next/router";
import { type ComponentProps, useMemo } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { api } from "@/src/utils/api";
import { ConnectedReportBlock } from "./components/ReportBlock/ConnectedReportBlock";
import { useReportReader } from "./hooks/useReportReader";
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
  const search = reportSearch(asPath);
  const ref = { projectId, reportId };
  const { view, history } = useReportReader(ref, documentId, revision);
  const reportsPath = `/project/${encodeURIComponent(projectId)}/reports`;
  const reportPath = `${reportsPath}/${encodeURIComponent(reportId)}`;
  const listSearch = new URLSearchParams(search);
  listSearch.delete("revision");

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
        ? extractDocumentEntityRefs(activeJsonl, { projectId, reportId })
        : { traceIds: [], observations: [], skillRefs: [] },
    [activeJsonl, projectId, reportId],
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
    <ReportReader
      reportsPath={withReportSearch(reportsPath, listSearch.toString())}
      search={search}
      reportPath={reportPath}
      revision={revision}
      linkContext={ref}
      resolvedEntities={resolvedEntities.data}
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
  );
}
