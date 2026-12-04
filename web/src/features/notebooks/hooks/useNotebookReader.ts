import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

type NotebookRef = { projectId: string; notebookId: string };

export function useNotebookReader(
  ref: NotebookRef,
  documentId?: string,
  revision?: number,
) {
  const view = api.notebooks.view.useQuery(
    { ...ref, documentId, revision },
    { meta: { silentAllErrors: true } },
  );
  const history = api.notebooks.history.useQuery(ref, {
    meta: { silentAllErrors: true },
  });
  const canPublish = useHasProjectAccess({
    projectId: ref.projectId,
    scope: "notebooks:CUD",
  });
  return { view, history, canPublish };
}
