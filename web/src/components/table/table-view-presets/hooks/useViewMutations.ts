import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import type { TableViewPresetState } from "@langfuse/shared";

export type SavedViewMutationAction =
  | "create"
  | "update"
  | "rename"
  | "delete"
  | "permalink";

type UseViewMutationsProps = {
  handleSetViewId: (viewId: string | null) => void;
  applyViewState: (view: TableViewPresetState) => void;
  onError?: (error: unknown, action: SavedViewMutationAction) => void;
};

export const useViewMutations = ({
  handleSetViewId,
  applyViewState,
  onError,
}: UseViewMutationsProps) => {
  const utils = api.useUtils();

  const errorOption = (action: SavedViewMutationAction) =>
    onError
      ? {
          onError: (error: unknown) => {
            reportTrpcErrorWithoutToast(error, "saved_views");
            onError(error, action);
          },
        }
      : {};

  const createMutation = api.TableViewPresets.create.useMutation({
    onSuccess: (data) => {
      utils.TableViewPresets.getByTableName.invalidate();
      applyViewState(data.view);
      handleSetViewId(data.view.id);
    },
    ...errorOption("create"),
  });

  const updateConfigMutation = api.TableViewPresets.update.useMutation({
    onSuccess: (data) => {
      utils.TableViewPresets.getById.invalidate({
        viewId: data.view.id,
      });
      utils.TableViewPresets.getByTableName.invalidate();
    },
    ...errorOption("update"),
  });

  const updateNameMutation = api.TableViewPresets.updateName.useMutation({
    onSuccess: () => {
      utils.TableViewPresets.getByTableName.invalidate();
    },
    ...errorOption("rename"),
  });

  const deleteMutation = api.TableViewPresets.delete.useMutation({
    onSuccess: () => {
      utils.TableViewPresets.getByTableName.invalidate();
      handleSetViewId(null);
    },
    ...errorOption("delete"),
  });

  const generatePermalinkMutation =
    api.TableViewPresets.generatePermalink.useMutation({
      ...errorOption("permalink"),
    });

  return {
    createMutation,
    updateConfigMutation,
    updateNameMutation,
    deleteMutation,
    generatePermalinkMutation,
  };
};
