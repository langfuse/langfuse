import { useRouter } from "next/router";
import { type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { ConnectedReportBlock } from "./components/ReportBlock/ConnectedReportBlock";
import { useReportReader } from "./hooks/useReportReader";
import { ReportReader } from "./ReportReader";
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
  const router = useRouter();
  const { asPath } = router;
  const search = reportSearch(asPath);
  const ref = { projectId, reportId };
  const { view, history } = useReportReader(ref, documentId, revision);
  const utils = api.useUtils();
  const canCud = useHasProjectAccess({ projectId, scope: "reports:CUD" });
  const canUnshareAny = useHasProjectAccess({
    projectId,
    scope: "reports:unshare",
  });
  const shareMutation = api.reports.share.useMutation({
    meta: { silentAllErrors: true },
  });
  const unshareMutation = api.reports.unshare.useMutation({
    meta: { silentAllErrors: true },
  });
  const reportsPath = `/project/${encodeURIComponent(projectId)}/reports`;
  const reportPath = `${reportsPath}/${encodeURIComponent(reportId)}`;
  const listSearch = new URLSearchParams(search);
  listSearch.delete("revision");
  const reportsHref = withReportSearch(reportsPath, listSearch.toString());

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

  const handleShare = async () => {
    await shareMutation.mutateAsync(ref);
    await Promise.all([
      utils.reports.view.invalidate({ projectId, reportId }),
      utils.reports.list.invalidate({ projectId }),
    ]);
  };

  const handleUnshare = async () => {
    const isOwner = view.data?.isOwner ?? false;
    const result = await unshareMutation.mutateAsync(ref);
    if (result.outcome === "deleted" || !isOwner) {
      await utils.reports.list.invalidate({ projectId });
      await router.push(reportsHref);
      return;
    }
    await Promise.all([
      utils.reports.view.invalidate({ projectId, reportId }),
      utils.reports.list.invalidate({ projectId }),
    ]);
  };

  const share = ((): ComponentProps<typeof ReportReader>["share"] => {
    const report = view.data;
    if (!report || view.isPending) return undefined;
    const isPending = shareMutation.isPending || unshareMutation.isPending;

    if (report.isOwner && (canCud || report.visibility === "PROJECT")) {
      return {
        mode: "owner",
        visibility: report.visibility,
        canShare: canCud,
        isPending,
        onShare: handleShare,
        onUnshare: handleUnshare,
      };
    }

    if (!report.isOwner && report.visibility === "PROJECT" && canUnshareAny) {
      return {
        mode: "adminUnshare",
        isOrphaned: report.isOrphaned,
        isPending,
        onUnshare: handleUnshare,
      };
    }

    return undefined;
  })();

  return (
    <ReportReader
      reportsPath={reportsHref}
      search={search}
      reportPath={reportPath}
      revision={revision}
      state={state}
      share={share}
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
