import { useRouter } from "next/router";
import { useState } from "react";
import { api, type RouterOutputs } from "@/src/utils/api";

type NotebookRef = { projectId: string; notebookId: string };

export function useNotebookPublishControls(
  ref: NotebookRef,
  revision: number | undefined,
  notebookPath: string,
) {
  const router = useRouter();
  const [validated, setValidated] = useState<
    NotebookRef & RouterOutputs["notebooks"]["validate"]
  >();
  const approval =
    validated?.projectId === ref.projectId &&
    validated.notebookId === ref.notebookId
      ? validated
      : undefined;
  const validate = api.notebooks.validate.useMutation();
  const publish = api.notebooks.publish.useMutation();
  const utils = api.useUtils();
  const approvalState = (() => {
    if (!approval) return "required";
    if (approval.revision !== revision) return "stale";
    return publish.isError ? "required" : "ready";
  })();

  return {
    notebookPath,
    revision: revision ?? 0,
    publication:
      publish.variables?.projectId === ref.projectId &&
      publish.variables.notebookId === ref.notebookId &&
      publish.variables.revision === revision
        ? publish.data
        : undefined,
    approval: approvalState,
    isPending: validate.isPending || publish.isPending,
    error: (validate.error ?? publish.error)?.message,
    onValidate: () => {
      setValidated(undefined);
      publish.reset();
      validate.mutate(ref, {
        onSuccess: (result) => {
          setValidated({ ...ref, ...result });
          if (result.revision !== revision)
            utils.notebooks.view.invalidate(ref);
        },
      });
    },
    onPublish: () => {
      if (!approval || approvalState !== "ready") return;
      publish.mutate(
        { ...ref, ...approval },
        {
          onSuccess: (result) => {
            utils.notebooks.history.invalidate(ref);
            router.push(result.url).catch(() => {
              // Keep the success link available if navigation fails.
            });
          },
        },
      );
    },
  } as const;
}
