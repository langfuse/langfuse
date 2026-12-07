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
  const [approval, setApproval] =
    useState<RouterOutputs["notebooks"]["validate"]>();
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
    publication: publish.data,
    approval: approvalState,
    isPending: validate.isPending || publish.isPending,
    error: (validate.error ?? publish.error)?.message,
    onValidate: () => {
      setApproval(undefined);
      publish.reset();
      validate.mutate(ref, {
        onSuccess: (result) => {
          setApproval(result);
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
