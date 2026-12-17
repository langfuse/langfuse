import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { type DefaultViewScope } from "@langfuse/shared/src/server";

interface UseDefaultViewMutationsProps {
  tableName: string;
  projectId: string;
  onError?: (error: unknown, action: "set" | "clear") => void;
}

export function useDefaultViewMutations({
  tableName,
  projectId,
  onError,
}: UseDefaultViewMutationsProps) {
  const utils = api.useUtils();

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
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "saved_views");
      onError?.(error, "set");
    },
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
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "saved_views");
      onError?.(error, "clear");
    },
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
