import { useRouter } from "next/router";
import { type ComponentProps } from "react";
import useLocalStorage from "@/src/components/useLocalStorage";
import { env } from "@/src/env.mjs";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { ConnectedDeleteReportDialogController } from "../../../ConnectedDeleteReportDialogController/ConnectedDeleteReportDialogController";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import {
  isAgentTool,
  type AgentTool,
} from "@/src/components/design-system/OpenInAgentButton/OpenInAgentButton";
import { ConnectedReportBlock } from "./components/ReportBlock/ConnectedReportBlock";
import { ConnectedReportEntityPeek } from "./components/ConnectedReportEntityPeek/ConnectedReportEntityPeek";
import { type ReportCtaConfig } from "./components/ReportDocument/components/ReportCtaBanner/ReportCtaBanner";
import { useReportExport } from "./hooks/useReportExport";
import { useReportReader } from "./hooks/useReportReader";
import {
  REPORT_PEEK_STRIP_PARAMS,
  useReportEntityPeek,
} from "./hooks/useReportEntityPeek";
import { ReportReader } from "./ReportReader";
import { reportSearch } from "../../../../fns/reportSearch";
import { withReportSearch } from "../../../../fns/withReportSearch";

const REMEMBERED_OPEN_IN_AGENT_TOOL_KEY = "langfuse-open-in-agent-tool";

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
  const rawSearch = new URLSearchParams(reportSearch(router.asPath));
  for (const param of REPORT_PEEK_STRIP_PARAMS) {
    rawSearch.delete(param);
  }
  const search = rawSearch.toString();
  const ref = { projectId, reportId };
  const { view, history } = useReportReader(
    ref,
    documentId,
    revision,
    readPath,
  );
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
  const origin =
    view.data?.appOrigin ??
    (typeof window !== "undefined" ? window.location.origin : undefined);
  const linkContext = {
    projectId,
    reportId,
    origin,
    basePath: env.NEXT_PUBLIC_BASE_PATH,
  };
  const reportsPath = `/project/${encodeURIComponent(projectId)}/reports`;
  const reportPath = `${reportsPath}/${encodeURIComponent(reportId)}`;
  const listSearch = new URLSearchParams(search);
  listSearch.delete("revision");
  const reportsHref = withReportSearch(reportsPath, listSearch.toString());

  const peek = useReportEntityPeek({
    projectId,
    isV4: readPath === "v4",
  });
  const isHaloLauncherVisible = useIsInAppAgentLauncherVisible();
  const { prefillAssistant } = useInAppAiAgent();
  const [storedAgentTool, setStoredAgentTool] = useLocalStorage<string | null>(
    REMEMBERED_OPEN_IN_AGENT_TOOL_KEY,
    null,
  );
  const rememberedTool: AgentTool | null = isAgentTool(storedAgentTool)
    ? storedAgentTool
    : null;
  const cta: ReportCtaConfig = {
    halo: isHaloLauncherVisible
      ? {
          status: "ready",
          onPrefill: (prompt) => {
            prefillAssistant(prompt, "report_cta");
          },
        }
      : {
          status: "unavailable",
          reason: "Halo is unavailable in this project.",
        },
    codingAgent: {
      rememberedTool,
      onOpenIn: (tool, href) => {
        setStoredAgentTool(tool);
        try {
          localStorage.setItem(
            REMEMBERED_OPEN_IN_AGENT_TOOL_KEY,
            JSON.stringify(tool),
          );
        } catch {
          // Storage unavailable; still hand off the deep link.
        }
        window.open(href, "_self");
      },
    },
  };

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
      await router.replace(reportsHref);
      await Promise.all([
        utils.reports.view.reset({ projectId, reportId }),
        utils.reports.history.reset({ projectId, reportId }),
      ]);
      return;
    }
    await Promise.all([
      utils.reports.view.invalidate({ projectId, reportId }),
      utils.reports.list.invalidate({ projectId }),
    ]);
  };

  const share = ((): ComponentProps<typeof ReportReader>["share"] => {
    const report = view.data;
    if (!report || view.isPending) return null;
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

    return null;
  })();

  const exportActions = useReportExport({
    projectId,
    reportId,
    revision:
      revision ?? (state.type === "ready" ? state.report.number : undefined),
    documentId: state.type === "ready" ? state.document?.id : undefined,
    layoutKind: state.type === "ready" ? state.report.layout.kind : undefined,
    readPath,
  });

  const resolvedEntities =
    state.type === "ready" && !view.isPlaceholderData
      ? view.data?.resolvedEntities
      : undefined;

  return (
    <>
      <ConnectedDeleteReportDialogController
        projectId={projectId}
        surface="detail"
        onAfterDelete={async () => {
          await router.replace(reportsHref);
        }}
      >
        {({ deleteDisabled, openDeleteDialog }) => {
          const effectiveDeleteDisabled =
            deleteDisabled ??
            (view.data && !view.data.isOwner
              ? { reason: "Only the report creator can delete this report." }
              : undefined);

          return (
            <ReportReader
              reportsPath={reportsHref}
              search={search}
              reportPath={reportPath}
              revision={revision}
              linkContext={linkContext}
              resolvedEntities={resolvedEntities}
              onPeekEntity={peek.openPeekEntity}
              cta={cta}
              exportActions={exportActions}
              share={share}
              deleteAction={{
                disabled: effectiveDeleteDisabled,
                onDelete: () => {
                  if (state.type !== "ready") return;
                  openDeleteDialog({
                    id: reportId,
                    title: state.report.title,
                  });
                },
              }}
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
        }}
      </ConnectedDeleteReportDialogController>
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
