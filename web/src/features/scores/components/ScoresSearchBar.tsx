import type { FilterState } from "@langfuse/shared";
import { useMemo, type ComponentProps } from "react";
import type { FilterConfig } from "@/src/features/filters/lib/filter-config";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import type { ManagedEnvironmentPolicyConfig } from "@/src/features/filters/lib/managedEnvironmentPolicy";

import { scoresFieldRegistry } from "@/src/features/scores/constants/scoresSearchRegistry";

export function ScoresSearchBar({
  projectId,
  isV4,
  filterConfig,
  filterState,
  managedEnvironmentPolicy,
  setFilterState,
  filterOptions,
  isLoading,
  erroredColumns,
  retryingColumns,
  onRetryColumn,
  inset = false,
  size = "default",
}: {
  projectId: string;
  isV4: boolean;
  filterConfig: FilterConfig;
  filterState: FilterState;
  managedEnvironmentPolicy?: ManagedEnvironmentPolicyConfig;
  setFilterState: (filters: FilterState) => void;
  filterOptions: Parameters<typeof toObservedOptions>[0];
  isLoading: boolean;
  erroredColumns?: ReadonlySet<string>;
  retryingColumns?: ReadonlySet<string>;
  onRetryColumn?: (column: string) => void;
  inset?: boolean;
  size?: ComponentProps<typeof TableSearchBar>["size"];
}) {
  const registry = useMemo(
    () => scoresFieldRegistry(filterConfig),
    [filterConfig],
  );
  const observed = toObservedOptions(filterOptions, isLoading);
  return (
    <TableSearchBar
      projectId={projectId}
      tableName="scores"
      isV4={isV4}
      filterState={filterState}
      managedEnvironmentPolicy={managedEnvironmentPolicy}
      setFilterState={setFilterState}
      observed={observed}
      erroredColumns={erroredColumns}
      retryingColumns={retryingColumns}
      onRetryColumn={onRetryColumn}
      registry={registry}
      inset={inset}
      size={size}
      spacing="page"
    />
  );
}
