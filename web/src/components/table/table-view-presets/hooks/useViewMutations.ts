import { api, reportTrpcError } from "@/src/utils/api";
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
  /**
   * Handles a mutation failure inline. Return `false` when the inline surface
   * is no longer visible so the failure falls back to an error toast.
   */
  onError?: (error: unknown, action: SavedViewMutationAction) => boolean | void;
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
            const handledInline = onError(error, action) !== false;
            reportTrpcError(error, "saved_views", {
              showToast: !handledInline,
            });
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
