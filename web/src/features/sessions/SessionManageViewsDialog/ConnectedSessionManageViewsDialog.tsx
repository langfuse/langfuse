import { type ComponentProps, useState } from "react";
import { TableViewPresetTableName, type FilterState } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { parseLegacySessionListFilters } from "../fns/parseLegacySessionListFilters";
import { SessionManageViewsDialog } from "./SessionManageViewsDialog";

export function ConnectedSessionManageViewsDialog({
  projectId,
  error,
  onApplyLegacyFilters,
  ...props
}: Pick<
  ComponentProps<typeof SessionManageViewsDialog>,
  | "pinnedViewIds"
  | "onReorder"
  | "onPin"
  | "onUnpin"
  | "onEditView"
  | "onDeleteView"
  | "onSetDefaultPin"
  | "error"
> & {
  projectId: string;
  onApplyLegacyFilters: (filters: FilterState) => void;
}) {
  const [legacyError, setLegacyError] = useState<string>();
  const views = api.sessionViews.list.useQuery({
    projectId,
  });
  const canEditPrivateViews = useHasProjectAccess({
    projectId,
    scope: "TableViewPresets:CUD",
  });
  const canEditProjectViews = useHasProjectAccess({
    projectId,
    scope: "SessionViews:CUD",
  });
  const canReadPresets = useHasProjectAccess({
    projectId,
    scope: "TableViewPresets:read",
  });
  const legacyViews = api.TableViewPresets.getByTableName.useQuery(
    { projectId, tableName: TableViewPresetTableName.SessionDetail },
    { enabled: !!projectId && canReadPresets },
  );
  return (
    <SessionManageViewsDialog
      {...props}
      views={views.data ?? []}
      canEdit={canEditPrivateViews || canEditProjectViews}
      isLoading={views.isLoading}
      error={error ?? views.error?.message}
      legacy={
        canReadPresets
          ? {
              views: legacyViews.data ?? [],
              isLoading: legacyViews.isLoading,
              error: legacyError ?? legacyViews.error?.message,
              onApply: (id) => {
                const preset = legacyViews.data?.find((view) => view.id === id);
                if (!preset) return;
                const filters = parseLegacySessionListFilters(preset.filters);
                if (filters === null || preset.searchQuery) {
                  setLegacyError(
                    "This legacy view uses filters or search that cannot be applied in the new session view.",
                  );
                  return;
                }
                setLegacyError(undefined);
                onApplyLegacyFilters(filters);
              },
            }
          : undefined
      }
    />
  );
}
