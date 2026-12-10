import { History } from "@langfuse/icons";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Sheet, SheetTrigger } from "@/src/components/ui/sheet";
import Page from "@/src/components/layouts/Page";
import { type ComponentProps } from "react";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { readingColumnClassName } from "@/src/components/layouts/reading-column";
import { type RouterOutputs } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { ReportDocument } from "./components/ReportDocument/ReportDocument";
import { ReportInbox } from "./components/ReportInbox/ReportInbox";
import { ReportProperties } from "./components/ReportProperties/ReportProperties";
import { getReportProperties } from "./fns/getReportProperties";
import { ReportRevisionHistory } from "./components/ReportRevisionHistory/ReportRevisionHistory";

type Report = RouterOutputs["reports"]["view"];
type Revision = RouterOutputs["reports"]["history"][number];

type ReaderState =
  | { type: "loading" }
  | { type: "unavailable" }
  | {
      type: "ready";
      report: Pick<
        Report,
        "title" | "number" | "publishedAt" | "layout" | "documents"
      >;
      history: Revision[];
      refreshFailed?: boolean;
      document?: { id: string; title: string; jsonl: string };
    };

export function ReportReader({
  reportPath,
  revision,
  state,
  renderLiveBlock,
  reportsPath,
}: {
  reportPath: string;
  revision?: number;
  state: ReaderState;
  renderLiveBlock: ComponentProps<typeof ReportDocument>["renderLiveBlock"];
  reportsPath?: string;
}) {
  const headerActions = state.type === "ready" && state.history.length > 0 && (
    <Sheet>
      <SheetTrigger asChild>
        <IconButton icon={History} label="Revision history" />
      </SheetTrigger>
      <ReportRevisionHistory
        reportPath={reportPath}
        revision={state.report.number}
        history={state.history}
        documentId={state.document?.id}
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
                <ReportInbox
                  layout={state.report.layout}
                  documents={state.report.documents}
                  documentId={state.document?.id}
                  reportPath={reportPath}
                  revision={revision}
                />
              )}
            {state.document ? (
              <article className="@container/report min-h-0 w-full min-w-0 flex-1 overflow-y-auto">
                <div
                  className={cn(
                    state.report.layout.kind === "inbox"
                      ? "mx-auto w-full max-w-5xl px-4 sm:px-6"
                      : readingColumnClassName,
                    "py-6 wrap-break-word",
                  )}
                >
                  {(showDocumentTitle || properties.length > 0) && (
                    <header className="mb-6 space-y-3">
                      {showDocumentTitle && (
                        <h2 className="text-xl font-bold wrap-break-word">
                          {documentTitle}
                        </h2>
                      )}
                      {properties.length > 0 && (
                        <ReportProperties
                          entries={properties}
                          placement="header"
                        />
                      )}
                    </header>
                  )}
                  <ReportDocument
                    key={`${state.report.number}:${state.document.id}`}
                    jsonl={state.document.jsonl}
                    renderLiveBlock={renderLiveBlock}
                  />
                </div>
              </article>
            ) : (
              <p className="text-muted-foreground w-full rounded-lg border border-dashed px-4 py-10 text-center text-sm">
                This Inbox has no visible documents.
              </p>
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
