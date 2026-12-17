import { useRouter } from "next/router";
import { type ComponentProps } from "react";
import useLocalStorage from "@/src/components/useLocalStorage";
import { env } from "@/src/env.mjs";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { isAgentTool } from "@/src/features/open-in-agent/fns/isAgentTool";
import { type AgentTool } from "@/src/features/open-in-agent/types";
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
  const { asPath } = useRouter();
  const rawSearch = new URLSearchParams(reportSearch(asPath));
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
      <ReportReader
        reportsPath={withReportSearch(reportsPath, listSearch.toString())}
        search={search}
        reportPath={reportPath}
        revision={revision}
        linkContext={linkContext}
        resolvedEntities={resolvedEntities}
        onPeekEntity={peek.openPeekEntity}
        cta={cta}
        exportActions={exportActions}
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
