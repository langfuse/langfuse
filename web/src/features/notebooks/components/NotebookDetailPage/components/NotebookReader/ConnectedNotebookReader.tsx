import { type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { ConnectedNotebookBlock } from "./components/NotebookLiveBlock/ConnectedNotebookBlock";
import { useNotebookReader } from "./hooks/useNotebookReader";
import { NotebookReader } from "./NotebookReader";

export function ConnectedNotebookReader({
  projectId,
  notebookId,
  documentId,
  revision,
  readPath,
}: {
  projectId: string;
  notebookId: string;
  documentId?: string;
  revision?: number;
  readPath: ResolvedReadPath;
}) {
  const ref = { projectId, notebookId };
  const { view, history } = useNotebookReader(ref, documentId, revision);
  const notebooksPath = `/project/${encodeURIComponent(projectId)}/notebooks`;
  const notebookPath = `${notebooksPath}/${encodeURIComponent(notebookId)}`;

  const state = ((): ComponentProps<typeof NotebookReader>["state"] => {
    if (view.isPending) return { type: "loading" };
    const notebook = view.data;
    if (!notebook) return { type: "unavailable" };
    const document = notebook.document;
    return {
      type: "ready",
      notebook,
      refreshFailed: view.isRefetchError,
      history: history.data ?? [],
      document: document && {
        id: document.documentId,
        title: document.title,
        jsonl: document.jsonl,
      },
    };
  })();

  return (
    <NotebookReader
      notebooksPath={notebooksPath}
      notebookPath={notebookPath}
      revision={revision}
      state={state}
      renderLiveBlock={(block) =>
        state.type === "ready" && state.document ? (
          <ConnectedNotebookBlock
            block={block}
            snapshot={{
              ...ref,
              documentId: state.document.id,
              revision,
              expectedRevision: state.notebook.number,
              readPath,
            }}
          />
        ) : null
      }
    />
  );
}
