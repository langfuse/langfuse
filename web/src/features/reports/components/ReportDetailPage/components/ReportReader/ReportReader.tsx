import {
  Check,
  Copy,
  Download,
  FileText,
  History,
  Lock,
  Share2,
  Trash2,
  Users,
} from "@langfuse/icons";
import {
  buildReportDocumentUrl,
  type ReportLinkContext,
  type ReportVisibility,
} from "@langfuse/shared";
import { HeaderActionButton } from "@/src/components/HeaderActionButton";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Sheet, SheetTrigger } from "@/src/components/ui/sheet";
import Page from "@/src/components/layouts/Page";
import {
  type ComponentProps,
  type RefCallback,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { readingColumnClassName } from "@/src/components/layouts/reading-column";
import { type RouterOutputs } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import {
  ReportDocument,
  type ReportPeekTarget,
} from "./components/ReportDocument/ReportDocument";
import { type ReportCtaConfig } from "./components/ReportDocument/components/ReportCtaBanner/ReportCtaBanner";
import { ReportInboxSidebar } from "./components/ReportInboxSidebar/ReportInboxSidebar";
import { ReportTableOfContents } from "./components/ReportTableOfContents/ReportTableOfContents";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { extractReportTocItems } from "./fns/extractReportTocItems";
import { useShouldShowReportToc } from "./hooks/useShouldShowReportToc";
import { getReportProperties } from "../../../../fns/getReportProperties";
import { ReportRevisionHistorySheet } from "./components/ReportRevisionHistorySheet/ReportRevisionHistorySheet";
import {
  ReportShareDialog,
  type ReportShareConfig,
} from "./components/ReportShareDialog/ReportShareDialog";

const propertyBadgeColors = {
  danger: "error",
  neutral: "filled",
  info: "info",
  success: "success",
  warning: "warning",
} as const;

const visibilityBadges = {
  PRIVATE: { text: "Private", color: "outline", icon: Lock },
  PROJECT: { text: "Project", color: "info", icon: Users },
} as const satisfies Record<
  ReportVisibility,
  {
    text: string;
    color: ComponentProps<typeof Badge>["color"];
    icon: ComponentProps<typeof Badge>["leadingIcon"];
  }
>;

type Report = RouterOutputs["reports"]["view"];
type Revision = RouterOutputs["reports"]["history"][number];

type ReaderState =
  | { type: "loading" }
  | { type: "unavailable" }
  | {
      type: "ready";
      report: Pick<
        Report,
        "title" | "number" | "layout" | "documents" | "visibility"
      >;
      history: Revision[];
      refreshFailed?: boolean;
      documentLoading?: boolean;
      pendingDocumentId?: string;
      document?: { id: string; title: string; jsonl: string };
    };

type ReportExportStatus =
  | "idle"
  | "downloading-markdown"
  | "downloading-pdf"
  | "copying"
  | "copied";

const DOWNLOAD_PDF_TITLES = {
  idle: "Download PDF",
  "downloading-markdown": "Download PDF",
  "downloading-pdf": "Downloading PDF…",
  copying: "Download PDF",
  copied: "Download PDF",
} satisfies Record<ReportExportStatus, string>;

const DOWNLOAD_MARKDOWN_TITLES = {
  idle: "Download Markdown",
  "downloading-markdown": "Downloading Markdown…",
  "downloading-pdf": "Download Markdown",
  copying: "Download Markdown",
  copied: "Download Markdown",
} satisfies Record<ReportExportStatus, string>;

const COPY_MARKDOWN_TITLES = {
  idle: "Copy as Markdown",
  "downloading-markdown": "Copy as Markdown",
  "downloading-pdf": "Copy as Markdown",
  copying: "Copying Markdown…",
  copied: "Copied as Markdown",
} satisfies Record<ReportExportStatus, string>;

type ReportExportActions = {
  status: ReportExportStatus;
  onDownloadPdf: () => void;
  onDownloadMarkdown: () => void;
  onCopyMarkdown: () => void;
};

type ReportDeleteAction = {
  disabled?: { reason: string };
  onDelete: () => void;
};

const NO_VISIBLE_DOCUMENTS_REASON = "No visible documents to export.";

function getDownloadDisabled(state: ReaderState, isExportBusy: boolean) {
  if (state.type === "ready" && state.report.documents.length === 0) {
    return { reason: NO_VISIBLE_DOCUMENTS_REASON };
  }
  if (isExportBusy) {
    return { reason: "Preparing export." };
  }
  return undefined;
}

function getCopyDisabled(state: ReaderState, isExportBusy: boolean) {
  if (state.type === "ready" && state.report.documents.length === 0) {
    return { reason: NO_VISIBLE_DOCUMENTS_REASON };
  }
  if (state.type === "ready" && !state.document) {
    return { reason: "No document selected." };
  }
  if (isExportBusy) {
    return { reason: "Preparing export." };
  }
  return undefined;
}

export function ReportReader({
  reportPath,
  revision,
  state,
  renderBlock,
  cta,
  reportsPath,
  search,
  share,
  exportActions,
  deleteAction,
  linkContext,
  resolvedEntities,
  onPeekEntity,
}: {
  reportPath: string;
  revision?: number;
  state: ReaderState;
  renderBlock: ComponentProps<typeof ReportDocument>["renderBlock"];
  cta: ReportCtaConfig;
  reportsPath?: string;
  search?: string;
  share: ReportShareConfig | null;
  exportActions?: ReportExportActions;
  deleteAction: ReportDeleteAction;
  linkContext?: ReportLinkContext;
  resolvedEntities?: RouterOutputs["reports"]["view"]["resolvedEntities"];
  onPeekEntity?: (target: ReportPeekTarget) => void;
}) {
  const scrollContainerRef = useRef<HTMLElement>(null);
  const sectionTargetsRef = useRef<Map<string, HTMLElement>>(new Map());
  const registerSectionTarget = useCallback(
    (
      id: string,
      options?: { isTocTarget?: boolean },
    ): RefCallback<HTMLElement> =>
      (element) => {
        if (!element) return;
        if (options?.isTocTarget || !sectionTargetsRef.current.has(id)) {
          sectionTargetsRef.current.set(id, element);
        }
        return () => {
          if (sectionTargetsRef.current.get(id) === element) {
            sectionTargetsRef.current.delete(id);
          }
        };
      },
    [],
  );
  const documentJsonl =
    state.type === "ready" ? state.document?.jsonl : undefined;
  const { items: tocItems, tocIdsByPath } = useMemo(
    () =>
      documentJsonl
        ? extractReportTocItems(documentJsonl)
        : {
            items: [],
            tocIdsByPath: new Map<string, string>(),
          },
    [documentJsonl],
  );
  const showToc = useShouldShowReportToc(
    scrollContainerRef,
    sectionTargetsRef,
    tocItems,
    documentJsonl,
  );
  const title = state.type === "ready" ? state.report.title : "Report";
  const visibilityBadge =
    state.type === "ready"
      ? visibilityBadges[state.report.visibility]
      : undefined;
  const isExportBusy =
    exportActions?.status === "downloading-markdown" ||
    exportActions?.status === "downloading-pdf" ||
    exportActions?.status === "copying";
  const downloadDisabled = getDownloadDisabled(state, isExportBusy);
  const copyDisabled = getCopyDisabled(state, isExportBusy);
  const headerActions =
    state.type === "ready" ? (
      <div className="flex items-center gap-1">
        {share ? (
          <DialogController
            renderDialog={({ closeDialog }) => (
              <ReportShareDialog
                share={share}
                reportTitle={title}
                closeDialog={closeDialog}
              />
            )}
          >
            {({ openDialog }) => (
              <HeaderActionButton
                label={share.mode === "owner" ? "Share" : "Unshare"}
                icon={
                  share.mode === "owner" ? (
                    <Share2 size="base" />
                  ) : (
                    <Lock size="base" />
                  )
                }
                showLabel
                onClick={openDialog}
              />
            )}
          </DialogController>
        ) : null}
        {exportActions ? (
          <DropdownMenu
            ariaLabel="Export report"
            placement="bottom-end"
            noCapture
            items={[
              {
                type: "item",
                id: "download-pdf",
                title: DOWNLOAD_PDF_TITLES[exportActions.status],
                icon: FileText,
                disabled: downloadDisabled,
                onClick: exportActions.onDownloadPdf,
              },
              {
                type: "item",
                id: "download-markdown",
                title: DOWNLOAD_MARKDOWN_TITLES[exportActions.status],
                icon: Download,
                disabled: downloadDisabled,
                onClick: exportActions.onDownloadMarkdown,
              },
              {
                type: "item",
                id: "copy-markdown",
                title: COPY_MARKDOWN_TITLES[exportActions.status],
                icon: exportActions.status === "copied" ? Check : Copy,
                disabled: copyDisabled,
                onClick: exportActions.onCopyMarkdown,
              },
            ]}
          >
            {({ getTriggerProps }) => (
              <HeaderActionButton
                {...getTriggerProps()}
                label="Export report"
                icon={<Download size="base" />}
              />
            )}
          </DropdownMenu>
        ) : null}
        {state.history.length > 0 ? (
          <Sheet>
            <SheetTrigger asChild>
              <HeaderActionButton
                label="Revision history"
                icon={<History size="base" />}
              />
            </SheetTrigger>
            <ReportRevisionHistorySheet
              reportPath={reportPath}
              search={search}
              revision={revision}
              history={state.history}
              documentId={state.pendingDocumentId ?? state.document?.id}
            />
          </Sheet>
        ) : null}
        {deleteAction.disabled ? (
          <DisabledActionTooltip label={deleteAction.disabled.reason}>
            <HeaderActionButton
              label="Delete report"
              icon={<Trash2 size="base" />}
              disabled
            />
          </DisabledActionTooltip>
        ) : (
          <HeaderActionButton
            label="Delete report"
            icon={<Trash2 size="base" />}
            onClick={deleteAction.onDelete}
          />
        )}
      </div>
    ) : null;

  const titleBadges = visibilityBadge ? (
    <Badge
      size="md"
      color={visibilityBadge.color}
      leadingIcon={visibilityBadge.icon}
      text={visibilityBadge.text}
    />
  ) : undefined;
  const documentTitle =
    state.type === "ready" ? state.document?.title : undefined;
  const showDocumentTitle =
    documentTitle !== undefined && documentTitle !== title;
  const readingLayout =
    state.type === "ready" && state.report.layout.kind === "default";
  const propertyDisplay =
    state.type === "ready" && state.report.layout.kind === "inbox"
      ? state.report.layout.propertyDisplay
      : undefined;
  const documentProperties =
    state.type === "ready" && state.report.layout.kind === "inbox"
      ? state.report.documents.find(
          ({ documentId }) => documentId === state.document?.id,
        )?.properties
      : undefined;
  const properties = getReportProperties(documentProperties, propertyDisplay);
  const documentTitles: Record<string, string> =
    state.type === "ready"
      ? Object.fromEntries(
          state.report.documents.map(({ documentId, title: docTitle }) => [
            documentId,
            docTitle,
          ]),
        )
      : {};
  const content = (
    <>
      {state.type === "loading" && (
        <div
          className="flex justify-center py-12"
          role="status"
          aria-label="Loading report"
        >
          <Spinner size="md" />
        </div>
      )}
      {(state.type === "unavailable" ||
        (state.type === "ready" && state.refreshFailed)) && (
        <p>Report or document unavailable.</p>
      )}
      {state.type === "ready" && (
        <div className="flex min-h-0 w-full flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {state.report.layout.kind === "inbox" &&
              state.report.documents.length > 0 && (
                <ReportInboxSidebar
                  layout={state.report.layout}
                  documents={state.report.documents}
                  documentId={state.document?.id}
                  reportPath={reportPath}
                  search={search}
                  revision={revision}
                />
              )}
            {state.document ? (
              <div className="@container/report relative flex min-h-0 min-w-0 flex-1">
                <article
                  ref={scrollContainerRef}
                  className="min-h-0 w-full min-w-0 flex-1 overflow-y-auto"
                >
                  <div
                    className={cn(
                      state.report.layout.kind === "inbox"
                        ? "mx-auto w-full max-w-4xl px-4 sm:px-6"
                        : readingColumnClassName,
                      "py-6 wrap-break-word",
                    )}
                  >
                    {(showDocumentTitle || properties.length > 0) && (
                      <header className="mb-6 space-y-3">
                        {showDocumentTitle && (
                          <h2 className="text-2xl leading-tight font-bold wrap-break-word">
                            {documentTitle}
                          </h2>
                        )}
                        {properties.length > 0 && (
                          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                            {properties.map(({ key, label, text, tone }) => (
                              <div
                                key={key}
                                className="flex min-w-0 items-baseline gap-1"
                              >
                                <dt className="text-muted-foreground shrink-0">
                                  {label}:
                                </dt>
                                <dd className="min-w-0 wrap-break-word">
                                  {tone ? (
                                    <Badge
                                      size="sm"
                                      text={text ?? ""}
                                      color={propertyBadgeColors[tone]}
                                    />
                                  ) : (
                                    <span
                                      className="bg-muted rounded px-1.5"
                                      title={text}
                                    >
                                      {text}
                                    </span>
                                  )}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </header>
                    )}
                    <ReportDocument
                      key={`${state.report.number}:${state.document.id}`}
                      jsonl={state.document.jsonl}
                      tocIdsByPath={tocIdsByPath}
                      sectionTargetsRef={sectionTargetsRef}
                      registerSectionTarget={registerSectionTarget}
                      renderBlock={renderBlock}
                      cta={cta}
                      promptContext={{
                        reportId:
                          linkContext?.reportId ??
                          reportPath.split("/").filter(Boolean).at(-1) ??
                          "",
                        reportTitle: state.report.title,
                        documentId: state.document.id,
                        revision: revision ?? state.report.number,
                        reportUrl: buildReportDocumentUrl({
                          reportPath,
                          documentId: state.document.id,
                          revision,
                          origin: linkContext?.origin,
                          basePath: linkContext?.basePath,
                        }),
                      }}
                      links={{
                        context: linkContext,
                        reportPath,
                        revision,
                        search,
                        documentTitles,
                        resolvedEntities,
                        onPeekEntity,
                      }}
                    />
                  </div>
                </article>
                {showToc && (
                  <ReportTableOfContents
                    key={`${state.report.number}:${state.document.id}`}
                    items={tocItems}
                    scrollContainerRef={scrollContainerRef}
                    sectionTargetsRef={sectionTargetsRef}
                  />
                )}
              </div>
            ) : (
              <ReportDocumentFallback loading={state.documentLoading} />
            )}
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="ph-no-capture contents">
      {reportsPath ? (
        <Page
          headerProps={{
            title,
            titleBadges,
            titleLayout: readingLayout ? "reading" : "full",
            actionButtonsRight: headerActions,
            mobileActionButtons: headerActions,
            breadcrumb: [{ name: "Reports", href: reportsPath }],
          }}
        >
          {content}
        </Page>
      ) : (
        <div className="flex h-dvh flex-col overflow-hidden">
          <header className="bg-background sticky top-0 z-20 shrink-0 border-b">
            <div
              className={cn(
                "flex min-h-11 items-center gap-2 px-4 py-1",
                readingLayout && readingColumnClassName,
              )}
            >
              <h1
                className="min-w-0 truncate text-base font-bold"
                title={title}
              >
                {title}
              </h1>
              {titleBadges}
              <div className="ml-auto shrink-0">{headerActions}</div>
            </div>
          </header>
          <main className="flex min-h-0 flex-1 flex-col">{content}</main>
        </div>
      )}
    </div>
  );
}

function ReportDocumentFallback({ loading }: { loading?: boolean }) {
  if (loading) {
    return (
      <div
        className="flex flex-1 justify-center py-12"
        role="status"
        aria-label="Loading document"
      >
        <Spinner size="md" />
      </div>
    );
  }
  return (
    <p className="text-muted-foreground w-full rounded-lg border border-dashed px-4 py-10 text-center text-sm">
      This Inbox has no visible documents.
    </p>
  );
}
