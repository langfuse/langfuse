import { useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";

import type {
  GatewaySubjectFilterDropdownProps,
  GatewaySubjectFilterOption,
} from "@/src/features/ai-gateway/components/GatewaySubjectFilterDropdown/GatewaySubjectFilterDropdown";
import { api } from "@/src/utils/api";

const EMPTY_OPTIONS: GatewaySubjectFilterOption[] = [];

const COPY_BY_KIND = {
  groups: {
    ariaLabel: "Filter by groups",
    placeholder: "Groups",
    searchPlaceholder: "Search groups…",
    emptyMessage: "No matching groups.",
    singular: "group",
    plural: "groups",
  },
  users: {
    ariaLabel: "Filter by users",
    placeholder: "Users",
    searchPlaceholder: "Search users…",
    emptyMessage: "No matching users.",
    singular: "user",
    plural: "users",
  },
} as const;

/** Server-backed searchable multi-select filter state for groups or users in AI Gateway tables. */
export function useGatewayEntityFilter({
  organizationId,
  kind,
  enabled,
  disabledReason,
  value,
  onChange,
}: {
  organizationId: string;
  kind: "groups" | "users";
  enabled: boolean;
  disabledReason?: string;
  value: string[];
  onChange: (next: string[]) => void;
}): GatewaySubjectFilterDropdownProps {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [cachedLabels, setCachedLabels] = useState<Record<string, string>>({});

  const optionsQuery = api.aiGateway.searchFilterOptions.useQuery(
    {
      orgId: organizationId,
      kind,
      searchQuery: search || undefined,
    },
    {
      enabled:
        enabled && disabledReason === undefined && (open || value.length > 0),
      placeholderData: keepPreviousData,
    },
  );

  const options = optionsQuery.data ?? EMPTY_OPTIONS;
  const copy = COPY_BY_KIND[kind];
  const selectedLabel = formatSelectedLabel({
    value,
    options,
    cachedLabels,
    singular: copy.singular,
    plural: copy.plural,
  });

  const handleChange = (next: string[]) => {
    if (next.length > 0 && options.length > 0) {
      setCachedLabels((previous) => {
        let updated: Record<string, string> | null = null;
        for (const option of options) {
          if (
            next.includes(option.value) &&
            previous[option.value] !== option.label
          ) {
            if (!updated) updated = { ...previous };
            updated[option.value] = option.label;
          }
        }
        return updated ?? previous;
      });
    }
    onChange(next);
  };

  return {
    ariaLabel: copy.ariaLabel,
    placeholder: copy.placeholder,
    searchPlaceholder: copy.searchPlaceholder,
    emptyMessage: optionsQuery.isLoading ? "Loading…" : copy.emptyMessage,
    value,
    selectedLabel,
    options,
    open,
    onOpenChange: setOpen,
    search,
    onSearchChange: setSearch,
    onChange: handleChange,
    disabledReason,
  };
}

function formatSelectedLabel({
  value,
  options,
  cachedLabels,
  singular,
  plural,
}: {
  value: string[];
  options: GatewaySubjectFilterOption[];
  cachedLabels: Record<string, string>;
  singular: string;
  plural: string;
}) {
  if (value.length === 0) return "";
  const optionLabelById = new Map(
    options.map((option) => [option.value, option.label]),
  );
  const resolved = value
    .map((id) => optionLabelById.get(id) ?? cachedLabels[id])
    .filter((label): label is string => Boolean(label));
  if (resolved.length === value.length) {
    return resolved.join(", ");
  }
  return `${value.length} ${value.length === 1 ? singular : plural}`;
}
