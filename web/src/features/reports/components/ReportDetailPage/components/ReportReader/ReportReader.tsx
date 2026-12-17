import { History } from "@langfuse/icons";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Sheet, SheetTrigger } from "@/src/components/ui/sheet";
import Page from "@/src/components/layouts/Page";
import { type ComponentProps, useMemo, useRef } from "react";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { readingColumnClassName } from "@/src/components/layouts/reading-column";
import { type RouterOutputs } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import {
  ReportDocument,
  type ReportPeekTarget,
} from "./components/ReportDocument/ReportDocument";
import { ReportInboxSidebar } from "./components/ReportInboxSidebar/ReportInboxSidebar";
import { ReportTableOfContents } from "./components/ReportTableOfContents/ReportTableOfContents";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { extractReportHeadings } from "./fns/extractReportHeadings";
import { getReportProperties } from "./fns/getReportProperties";
import { ReportRevisionHistorySheet } from "./components/ReportRevisionHistorySheet/ReportRevisionHistorySheet";
import { type ReportLinkContext } from "@langfuse/shared";

const propertyBadgeColors = {
  danger: "error",
  neutral: "filled",
  info: "info",
  success: "success",
  warning: "warning",
} as const;

type Report = RouterOutputs["reports"]["view"];
type Revision = RouterOutputs["reports"]["history"][number];

type ReaderState =
  | { type: "loading" }
  | { type: "unavailable" }
  | {
      type: "ready";
      report: Pick<Report, "title" | "number" | "layout" | "documents">;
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
  linkContext?: ReportLinkContext;
  resolvedEntities?: RouterOutputs["reports"]["view"]["resolvedEntities"];
  onPeekEntity?: (target: ReportPeekTarget) => void;
}) {
  const scrollContainerRef = useRef<HTMLElement>(null);
  const documentJsonl =
    state.type === "ready" ? state.document?.jsonl : undefined;
  const { headings, headingIdsByPath } = useMemo(
    () =>
      documentJsonl
        ? extractReportHeadings(documentJsonl)
        : {
            headings: [],
            headingIdsByPath: new Map<string, string>(),
          },
    [documentJsonl],
  );
  const headerActions = state.type === "ready" && state.history.length > 0 && (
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
  );

  const title = state.type === "ready" ? state.report.title : "Report";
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
              <article
                ref={scrollContainerRef}
                className="@container/report min-h-0 w-full min-w-0 flex-1 overflow-y-auto"
              >
                <div
                  className={
                    headings.length > 0
                      ? "flex w-full items-start @[82rem]/report:grid @[82rem]/report:grid-cols-[minmax(13rem,1fr)_minmax(0,56rem)_minmax(13rem,1fr)]"
                      : undefined
                  }
                >
                  {headings.length > 0 && (
                    <div
                      className="hidden @[82rem]/report:block"
                      aria-hidden="true"
                    />
                  )}
                  <div
                    className={cn(
                      state.report.layout.kind === "inbox"
                        ? "mx-auto w-full max-w-4xl px-4 sm:px-6"
                        : readingColumnClassName,
                      headings.length > 0 && "min-w-0 flex-1",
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
                      headingIdsByPath={headingIdsByPath}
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
                  {headings.length > 0 && (
                    <ReportTableOfContents
                      key={`${state.report.number}:${state.document.id}`}
                      headings={headings}
                      scrollContainerRef={scrollContainerRef}
                    />
                  )}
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
            titleBadges: <FeatureReleaseStatus status="internal" />,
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
              <FeatureReleaseStatus status="internal" />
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
