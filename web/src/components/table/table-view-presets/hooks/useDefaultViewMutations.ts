import { api, reportTrpcError } from "@/src/utils/api";
import { type DefaultViewScope } from "@langfuse/shared/src/server";

interface UseDefaultViewMutationsProps {
  tableName: string;
  projectId: string;
  /**
   * Handles a mutation failure inline. Return `false` when the inline surface
   * is no longer visible so the failure falls back to an error toast.
   */
  onError?: (error: unknown, action: "set" | "clear") => boolean | void;
}

export function useDefaultViewMutations({
  tableName,
  projectId,
  onError,
}: UseDefaultViewMutationsProps) {
  const utils = api.useUtils();

  const errorOption = (action: "set" | "clear") =>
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

  const setAsDefault = api.TableViewPresets.setAsDefault.useMutation({
    onSuccess: () => {
      utils.TableViewPresets.getDefault.invalidate({
        projectId,
        viewName: tableName,
      });
      utils.TableViewPresets.getDefaultAssignments.invalidate({
        projectId,
        viewName: tableName,
      });
    },
    ...errorOption("set"),
  });

  const clearDefault = api.TableViewPresets.clearDefault.useMutation({
    onSuccess: () => {
      utils.TableViewPresets.getDefault.invalidate({
        projectId,
        viewName: tableName,
      });
      utils.TableViewPresets.getDefaultAssignments.invalidate({
        projectId,
        viewName: tableName,
      });
    },
    ...errorOption("clear"),
  });

  const setViewAsDefault = (viewId: string, scope: DefaultViewScope) => {
    setAsDefault.mutate({
      projectId,
      viewId,
      viewName: tableName,
      scope,
    });
  };

  const clearViewDefault = (scope: DefaultViewScope) => {
    clearDefault.mutate({
      projectId,
      viewName: tableName,
      scope,
    });
  };

  return {
    setViewAsDefault,
    clearViewDefault,
    isSettingDefault: setAsDefault.isPending || clearDefault.isPending,
  };
}
