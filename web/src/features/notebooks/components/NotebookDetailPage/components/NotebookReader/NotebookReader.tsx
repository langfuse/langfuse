import { History } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Sheet, SheetTrigger } from "@/src/components/ui/sheet";
import Page from "@/src/components/layouts/Page";
import { type ComponentProps } from "react";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { readingColumnClassName } from "@/src/components/layouts/reading-column";
import { type RouterOutputs } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { NotebookDocument } from "./components/NotebookDocument/NotebookDocument";
import { NotebookInbox } from "./components/NotebookInbox/NotebookInbox";
import { NotebookProperties } from "./components/NotebookProperties/NotebookProperties";
import { getNotebookProperties } from "./fns/getNotebookProperties";
import { NotebookPublishControls } from "./components/NotebookPublishControls/NotebookPublishControls";
import { NotebookRevisionHistory } from "./components/NotebookRevisionHistory/NotebookRevisionHistory";

type Notebook = RouterOutputs["notebooks"]["view"];
type Revision = RouterOutputs["notebooks"]["history"][number];

type ReaderState =
  | { type: "loading" }
  | { type: "unavailable" }
  | {
      type: "ready";
      notebook: Pick<
        Notebook,
        "title" | "number" | "publishedAt" | "layout" | "documents"
      >;
      history: Revision[];
      refreshFailed?: boolean;
      document?: { id: string; title: string; jsonl: string };
      publishControls?: ComponentProps<typeof NotebookPublishControls>;
    };

export function NotebookReader({
  notebookPath,
  revision,
  state,
  renderLiveBlock,
  notebooksPath,
}: {
  notebookPath: string;
  revision?: number;
  state: ReaderState;
  renderLiveBlock: ComponentProps<typeof NotebookDocument>["renderLiveBlock"];
  notebooksPath?: string;
}) {
  const headerActions = state.type === "ready" && state.history.length > 0 && (
    <Sheet>
      <SheetTrigger asChild>
        <IconButton icon={History} label="Revision history" />
      </SheetTrigger>
      <NotebookRevisionHistory
        notebookPath={notebookPath}
        revision={state.notebook.number}
        history={state.history}
        documentId={state.document?.id}
      />
    </Sheet>
  );

  const title = state.type === "ready" ? state.notebook.title : "Notebook";
  const readingLayout =
    state.type === "ready" && state.notebook.layout.kind === "default";
  const propertyDisplay =
    state.type === "ready" && state.notebook.layout.kind === "inbox"
      ? state.notebook.layout.propertyDisplay
      : undefined;
  const documentProperties =
    state.type === "ready" && state.notebook.layout.kind === "inbox"
      ? state.notebook.documents.find(
          ({ documentId }) => documentId === state.document?.id,
        )?.properties
      : undefined;
  const properties = getNotebookProperties(documentProperties, propertyDisplay);
  const content = (
    <>
      {state.type === "ready" && state.publishControls && (
        <div className="flex justify-end border-b px-4 py-2">
          <NotebookPublishControls {...state.publishControls} />
        </div>
      )}

      {state.type === "loading" && (
        <div
          className="flex justify-center py-12"
          role="status"
          aria-label="Loading notebook"
        >
          <Spinner size="md" />
        </div>
      )}
      {(state.type === "unavailable" ||
        (state.type === "ready" && state.refreshFailed)) && (
        <p>Notebook or document unavailable.</p>
      )}
      {state.type === "ready" && (
        <div className="flex min-h-0 w-full flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {state.notebook.layout.kind === "inbox" &&
              state.notebook.documents.length > 0 && (
                <NotebookInbox
                  layout={state.notebook.layout}
                  documents={state.notebook.documents}
                  documentId={state.document?.id}
                  notebookPath={notebookPath}
                  revision={revision}
                />
              )}
            {state.document ? (
              <article className="@container/notebook min-h-0 w-full min-w-0 flex-1 overflow-y-auto">
                <div
                  className={cn(
                    state.notebook.layout.kind === "inbox"
                      ? "mx-auto w-full max-w-5xl px-4 sm:px-6"
                      : readingColumnClassName,
                    "py-6 wrap-break-word",
                  )}
                >
                  <header className="mb-6 space-y-3">
                    <h2 className="text-xl font-bold wrap-break-word">
                      {state.document.title}
                    </h2>
                    {properties.length > 0 && (
                      <NotebookProperties
                        entries={properties}
                        placement="header"
                      />
                    )}
                  </header>
                  <NotebookDocument
                    key={`${state.notebook.number}:${state.document.id}`}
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
      {notebooksPath ? (
        <Page
          headerProps={{
            title,
            titleLayout: readingLayout ? "reading" : "full",
            actionButtonsRight: headerActions,
            mobileActionButtons: headerActions,
            breadcrumb: [{ name: "Notebooks", href: notebooksPath }],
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
              <div className="ml-auto shrink-0">{headerActions}</div>
            </div>
          </header>
          <main className="flex min-h-0 flex-1 flex-col">{content}</main>
        </div>
      )}
    </div>
  );
}
