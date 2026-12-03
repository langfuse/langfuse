import { useState, type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api, type RouterOutputs } from "@/src/utils/api";
import { ConnectedNotebookBlocks } from "../NotebookBlocks/ConnectedNotebookBlocks";
import { NotebookReader } from "./NotebookReader";
import { NotebookPublishControls } from "./components/NotebookPublishControls/NotebookPublishControls";

function ConnectedNotebookPublishControls({
  projectId,
  notebookId,
  revision,
  notebookPath,
}: {
  projectId: string;
  notebookId: string;
  revision: number;
  notebookPath: string;
}) {
  const [approval, setApproval] =
    useState<RouterOutputs["notebooks"]["validate"]>();
  const validate = api.notebooks.validate.useMutation();
  const publish = api.notebooks.publish.useMutation();
  const utils = api.useUtils();
  const ref = { projectId, notebookId };
  const approvalState = (() => {
    if (!approval) return "required";
    if (approval.revision !== revision) return "stale";
    return publish.isError ? "required" : "ready";
  })();

  return (
    <NotebookPublishControls
      notebookPath={notebookPath}
      revision={revision}
      publication={publish.data}
      approval={approvalState}
      isPending={validate.isPending || publish.isPending}
      error={(validate.error ?? publish.error)?.message}
      onValidate={() => {
        setApproval(undefined);
        publish.reset();
        validate.mutate(ref, {
          onSuccess: (result) => {
            setApproval(result);
            if (result.revision !== revision)
              utils.notebooks.view.invalidate(ref);
          },
        });
      }}
      onPublish={() => {
        if (!approval || approvalState !== "ready") return;
        publish.mutate(
          { ...ref, ...approval },
          {
            onSuccess: () => {
              utils.notebooks.history.invalidate(ref);
              utils.notebooks.view.invalidate(ref);
            },
          },
        );
      }}
    />
  );
}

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
  const view = api.notebooks.view.useQuery(
    { ...ref, documentId, revision },
    { meta: { silentAllErrors: true } },
  );
  const history = api.notebooks.history.useQuery(ref, {
    meta: { silentAllErrors: true },
  });
  const canPublish = useHasProjectAccess({ projectId, scope: "notebooks:CUD" });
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
      history: history.data,
      document: document && {
        id: document.documentId,
        title: document.title,
        content: (
          <ConnectedNotebookBlocks
            key={`${notebook.number}:${document.documentId}`}
            jsonl={document.jsonl}
            snapshot={{
              ...ref,
              documentId: document.documentId,
              revision,
              expectedRevision: notebook.number,
              readPath,
            }}
          />
        ),
      },
      publishControls: canPublish && !notebook.publishedAt && (
        <ConnectedNotebookPublishControls
          key={`${notebookId}:${notebook.number}`}
          {...ref}
          revision={notebook.number}
          notebookPath={notebookPath}
        />
      ),
    };
  })();

  return (
    <NotebookReader
      notebooksPath={notebooksPath}
      notebookPath={notebookPath}
      revision={revision}
      state={state}
    />
  );
}
