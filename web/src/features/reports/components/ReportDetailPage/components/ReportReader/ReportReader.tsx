import { History, Lock, Share2, Users } from "@langfuse/icons";
import {
  type ReportLinkContext,
  type ReportVisibility,
} from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Sheet, SheetTrigger } from "@/src/components/ui/sheet";
import Page from "@/src/components/layouts/Page";
import { type ComponentProps } from "react";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { readingColumnClassName } from "@/src/components/layouts/reading-column";
import { type RouterOutputs } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import {
  ReportDocument,
  type ReportPeekTarget,
} from "./components/ReportDocument/ReportDocument";
import { ReportInboxSidebar } from "./components/ReportInboxSidebar/ReportInboxSidebar";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { getReportProperties } from "./fns/getReportProperties";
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

export function ReportReader({
  reportPath,
  revision,
  state,
  renderBlock,
  reportsPath,
  search,
  share,
  linkContext,
  resolvedEntities,
  onPeekEntity,
}: {
  reportPath: string;
  revision?: number;
  state: ReaderState;
  renderBlock: ComponentProps<typeof ReportDocument>["renderBlock"];
  reportsPath?: string;
  search?: string;
  share: ReportShareConfig | null;
  linkContext?: ReportLinkContext;
  resolvedEntities?: RouterOutputs["reports"]["view"]["resolvedEntities"];
  onPeekEntity?: (target: ReportPeekTarget) => void;
}) {
  const title = state.type === "ready" ? state.report.title : "Report";
  const visibilityBadge =
    state.type === "ready"
      ? visibilityBadges[state.report.visibility]
      : undefined;

  const headerActions =
    state.type === "ready" && (share || state.history.length > 0) ? (
      <div className="flex items-center gap-2">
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
              <Button
                variant="outline"
                size="sm"
                icon={share.mode === "owner" ? Share2 : Lock}
                text={share.mode === "owner" ? "Share" : "Unshare"}
                onClick={openDialog}
              />
            )}
          </DialogController>
        ) : null}
        {state.history.length > 0 ? (
          <Sheet>
            <SheetTrigger asChild>
              <IconButton icon={History} label="Revision history" />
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
      </div>
    ) : null;

  const titleBadges = (
    <>
      <FeatureReleaseStatus status="internal" />
      {visibilityBadge ? (
        <Badge
          size="md"
          color={visibilityBadge.color}
          leadingIcon={visibilityBadge.icon}
          text={visibilityBadge.text}
        />
      ) : null}
    </>
  );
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
              <article className="@container/report min-h-0 w-full min-w-0 flex-1 overflow-y-auto">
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
                    renderBlock={renderBlock}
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
