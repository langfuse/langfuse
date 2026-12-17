import { useMemo } from "react";
import {
  SYSTEM_TABLE_VIEW_PRESET_CATEGORIES_ORDERED,
  SystemTableViewPresetCategory,
  TableViewPresetTableName,
  type TableViewPresetState,
} from "@langfuse/shared";
import { useViewData } from "@/src/components/table/table-view-presets/hooks/useViewData";
import type { RouterOutput } from "@/src/utils/types";

export type CategoryPresetChipItem = {
  id: string;
  name: string;
  description?: string;
  state?: TableViewPresetState;
  disabled?: boolean;
};

export type CategoryPresetChipCatalog = {
  presetsByCategory: Map<
    SystemTableViewPresetCategory,
    CategoryPresetChipItem[]
  >;
  categories: SystemTableViewPresetCategory[];
};

const LOW_QUALITY_COMING_SOON: CategoryPresetChipItem = {
  id: "__coming_soon_low_quality",
  name: "Low quality",
  description:
    "Surface low eval scores & negative feedback — e.g. faithfulness < 0.7, CSAT ≤ 3",
  disabled: true,
};

type TableViewPresetsList = RouterOutput["TableViewPresets"]["getByTableName"];

function buildCategoryPresetChipCatalog(
  tableViewPresetsList: TableViewPresetsList | undefined,
): CategoryPresetChipCatalog | null {
  if (!tableViewPresetsList) return null;

  const grouped = new Map<
    SystemTableViewPresetCategory,
    CategoryPresetChipItem[]
  >();
  for (const view of tableViewPresetsList) {
    if (!view.category) continue;
    const list = grouped.get(view.category) ?? [];
    list.push({
      id: view.id,
      name: view.name,
      description: view.description,
      state: {
        filters: view.filters,
        orderBy: view.orderBy,
        columnOrder: view.columnOrder,
        columnVisibility: view.columnVisibility,
        searchQuery: view.searchQuery,
      },
    });
    grouped.set(view.category, list);
  }

  const errorsList = grouped.get(SystemTableViewPresetCategory.Errors);
  if (errorsList) {
    grouped.set(SystemTableViewPresetCategory.Errors, [
      ...errorsList,
      LOW_QUALITY_COMING_SOON,
    ]);
  }

  const categories = SYSTEM_TABLE_VIEW_PRESET_CATEGORIES_ORDERED.filter(
    (category) => (grouped.get(category)?.length ?? 0) > 0,
  );

  if (categories.length === 0) return null;

  return { presetsByCategory: grouped, categories };
}

export function useCategoryPresetChipCatalog(
  projectId: string,
  enabled = true,
) {
  const { TableViewPresetsList } = useViewData({
    tableName: TableViewPresetTableName.ObservationsEvents,
    projectId,
    enabled,
  });

  return useMemo(
    () => buildCategoryPresetChipCatalog(TableViewPresetsList),
    [TableViewPresetsList],
  );
}
