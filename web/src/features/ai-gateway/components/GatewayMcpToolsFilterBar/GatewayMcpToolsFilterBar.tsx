import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import type {
  GatewayMcpToolTypeCounts,
  GatewayMcpToolTypeFilter,
} from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";

const CORE_TYPE_FILTERS: ReadonlyArray<{
  value: GatewayMcpToolTypeFilter;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "read_only", label: "Read-only" },
  { value: "write", label: "Write" },
  { value: "destructive", label: "Destructive" },
];

export type GatewayMcpToolsFilterBarProps = {
  searchQuery: string;
  searchPlaceholder: string;
  typeFilter: GatewayMcpToolTypeFilter;
  counts: GatewayMcpToolTypeCounts;
  isLoading: boolean;
  onSearchChange: (value: string) => void;
  onTypeFilterChange: (value: GatewayMcpToolTypeFilter) => void;
};

/** Shared search input + tool-type tabs used on both the server Tools tab and virtual server tool picker. */
export function GatewayMcpToolsFilterBar({
  searchQuery,
  searchPlaceholder,
  typeFilter,
  counts,
  isLoading,
  onSearchChange,
  onTypeFilterChange,
}: GatewayMcpToolsFilterBarProps) {
  const typeFilterOptions =
    counts.unspecified > 0
      ? [
          ...CORE_TYPE_FILTERS,
          { value: "unspecified" as const, label: "Unspecified" },
        ]
      : CORE_TYPE_FILTERS;

  const handleValueChange = (value: string) => {
    if (isGatewayMcpToolTypeFilter(value)) {
      onTypeFilterChange(value);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <div className="min-w-44 flex-1 sm:max-w-sm">
        <SearchInput
          value={searchQuery}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          onChange={onSearchChange}
          onSubmit={onSearchChange}
        />
      </div>
      <div className="overflow-x-auto">
        <Tabs value={typeFilter} onValueChange={handleValueChange}>
          <Tabs.List variant="inset" size="md" aria-label="Filter by tool type">
            {typeFilterOptions.map((option) => (
              <Tabs.Trigger
                key={option.value}
                value={option.value}
                label={option.label}
                count={isLoading ? undefined : counts[option.value]}
              />
            ))}
          </Tabs.List>
        </Tabs>
      </div>
    </div>
  );
}

function isGatewayMcpToolTypeFilter(
  value: string,
): value is GatewayMcpToolTypeFilter {
  return (
    value === "all" ||
    value === "read_only" ||
    value === "write" ||
    value === "destructive" ||
    value === "unspecified"
  );
}
