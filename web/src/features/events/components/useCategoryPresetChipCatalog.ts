import { useMemo } from "react";
import { TableViewPresetTableName } from "@langfuse/shared";
import { useViewData } from "@/src/components/table/table-view-presets/hooks/useViewData";
import { buildCategoryPresetChipCatalog } from "@/src/features/events/components/categoryPresetChipCatalog";

export function useCategoryPresetChipCatalog(projectId: string) {
  const { TableViewPresetsList } = useViewData({
    tableName: TableViewPresetTableName.ObservationsEvents,
    projectId,
  });

  return useMemo(
    () => buildCategoryPresetChipCatalog(TableViewPresetsList),
    [TableViewPresetsList],
  );
}
