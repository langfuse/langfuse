import Link from "next/link";
import { type ReactNode } from "react";
import Page from "@/src/components/layouts/Page";
import { type RouterOutputs } from "@/src/utils/api";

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
      history?: Pick<Revision, "number" | "publishedAt">[];
      refreshFailed?: boolean;
      document?: { id: string; title: string; content: ReactNode };
      publishControls?: ReactNode;
    };

export function NotebookReader({
  notebooksPath,
  notebookPath,
  revision,
  state,
}: {
  notebooksPath: string;
  notebookPath: string;
  revision?: number;
  state: ReaderState;
}) {
  return (
    <Page
      withPadding
      scrollable
      headerProps={{
        title: state.type === "ready" ? state.notebook.title : "Notebook",
        breadcrumb: [{ name: "Notebooks", href: notebooksPath }],
      }}
    >
      {state.type === "loading" && <p>Loading notebook…</p>}
      {(state.type === "unavailable" ||
        (state.type === "ready" && state.refreshFailed)) && (
        <p>Notebook or document unavailable.</p>
      )}
      {state.type === "ready" && (
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
          <div className="bg-muted/40 flex flex-wrap items-start gap-x-4 gap-y-3 rounded-lg border p-3 text-sm sm:p-4">
            <span className="bg-background rounded-full border px-2.5 py-1 font-bold">
              {state.notebook.publishedAt ? "Publication" : "Draft"}{" "}
              {state.notebook.number}
            </span>
            {state.history && (
              <details>
                <summary className="text-muted-foreground hover:text-foreground cursor-pointer rounded px-1 py-1">
                  Revision history
                </summary>
                <ul className="mt-2 space-y-0.5 border-l pl-2">
                  {state.history.map(({ number, publishedAt }) => (
                    <li key={number}>
                      <Link
                        className="hover:bg-muted block rounded px-2 py-1"
                        href={
                          publishedAt
                            ? `${notebookPath}?revision=${number}`
                            : notebookPath
                        }
                      >
                        {publishedAt ? "Publication" : "Current draft"} {number}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {state.publishControls && (
              <div className="min-w-0 basis-full lg:ml-auto lg:basis-auto">
                {state.publishControls}
              </div>
            )}
          </div>
          <div className="flex flex-col items-start gap-6 md:flex-row">
            {state.notebook.layout.kind === "inbox" &&
              state.notebook.documents.length > 0 && (
                <nav
                  aria-label="Notebook documents"
                  className="bg-muted/30 w-full shrink-0 space-y-1 rounded-lg border p-2 md:w-56"
                >
                  <h2 className="text-muted-foreground px-2 py-1 text-xs font-bold">
                    Inbox
                  </h2>
                  {state.notebook.documents.map(
                    ({ documentId, title, properties }) => (
                      <Link
                        key={documentId}
                        href={`${notebookPath}/${encodeURIComponent(documentId)}${revision ? `?revision=${revision}` : ""}`}
                        aria-current={
                          documentId === state.document?.id ? "page" : undefined
                        }
                        className="hover:bg-muted aria-[current=page]:bg-background aria-[current=page]:border-l-primary block rounded-md border-l-2 border-transparent px-3 py-2 text-sm break-words"
                      >
                        <span className="font-bold">{title}</span>
                        {properties &&
                          typeof properties === "object" &&
                          !Array.isArray(properties) && (
                            <dl className="text-muted-foreground mt-1 text-xs">
                              {Object.entries(properties).map(
                                ([name, value]) => (
                                  <div key={name}>
                                    <dt className="inline">{name}: </dt>
                                    <dd className="inline">
                                      {typeof value === "string"
                                        ? value
                                        : JSON.stringify(value)}
                                    </dd>
                                  </div>
                                ),
                              )}
                            </dl>
                          )}
                      </Link>
                    ),
                  )}
                </nav>
              )}
            {state.document ? (
              <article className="bg-card w-full min-w-0 flex-1 rounded-lg border p-4 break-words sm:p-6">
                <h2 className="mb-5 border-b pb-4 text-xl font-bold">
                  {state.document.title}
                </h2>
                <div className="max-w-4xl">{state.document.content}</div>
              </article>
            ) : (
              <p className="text-muted-foreground w-full rounded-lg border border-dashed px-4 py-10 text-center text-sm">
                This Inbox has no visible documents.
              </p>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}
