import { useMemo, useState, type Ref } from "react";
import {
  Hash,
  LayoutGrid,
  Plug,
  Wrench,
  type IconComponent,
} from "@langfuse/icons";

import {
  AsyncAutocompleteInput,
  type AsyncAutocompleteOption,
} from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { describeGatewayMcpToolPattern } from "@/src/features/ai-gateway/fns/describeGatewayMcpToolPattern";
import { addGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/addGatewayPatterns";
import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import {
  getGatewayMcpToolPatternSuggestions,
  type GatewayMcpToolPatternSuggestion,
} from "@/src/features/ai-gateway/fns/getGatewayMcpToolPatternSuggestions";
import type { GatewayMcpAccessCatalog } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";

const EMPTY_CATALOG: GatewayMcpAccessCatalog = { servers: [] };
const ALL_TOOLS_VALUE = "__all_mcp_tools__";
const ALL_TOOLS_LABEL = "All tools";

export type McpToolPatternsInputProps = {
  label: string;
  describedById: string | undefined;
  name: string;
  patterns: string[];
  catalog: GatewayMcpAccessCatalog | undefined;
  isCatalogLoading?: boolean;
  onPatternsChange: (patterns: string[]) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLInputElement>;
};

/**
 * Pattern chips with an inline autocomplete suggesting MCP servers, discovered
 * tools, and typed glob/exclude patterns. Shows a compact notice when any
 * server's tools could not be listed while still allowing patterns.
 */
export function McpToolPatternsInput({
  label,
  describedById,
  name,
  patterns,
  catalog = EMPTY_CATALOG,
  isCatalogLoading = false,
  onPatternsChange,
  onBlur,
  inputRef,
}: McpToolPatternsInputProps) {
  const [query, setQuery] = useState("");

  const unavailableServerNames = useMemo(
    () =>
      catalog.servers
        .filter((server) => server.toolsUnavailable)
        .map((server) => server.name),
    [catalog.servers],
  );

  const selectedItems = useMemo<AsyncAutocompleteOption[]>(
    () =>
      patterns.map((pattern) => {
        if (pattern === "*") {
          return {
            value: pattern,
            label: ALL_TOOLS_LABEL,
            title: describeGatewayMcpToolPattern(pattern),
          };
        }
        const isExclude = isGatewayExcludePattern(pattern);
        return {
          value: pattern,
          label: isExclude ? pattern.slice(1) : pattern,
          title: describeGatewayMcpToolPattern(pattern),
          strikethrough: isExclude,
        };
      }),
    [patterns],
  );

  const options = useMemo<AsyncAutocompleteOption[]>(() => {
    const suggestions = getGatewayMcpToolPatternSuggestions(
      query,
      catalog,
      patterns,
    );
    return suggestions.map((suggestion) => ({
      value: suggestion.pattern ?? ALL_TOOLS_VALUE,
      label: suggestion.pattern ?? ALL_TOOLS_LABEL,
      icon: toSuggestionIcon(suggestion),
      mono: suggestion.pattern !== null,
      checked: isSuggestionChecked(suggestion.pattern, patterns),
    }));
  }, [query, catalog, patterns]);

  const handleOptionSelect = (option: AsyncAutocompleteOption) => {
    setQuery("");
    if (option.value === ALL_TOOLS_VALUE) {
      onPatternsChange(
        patterns.includes("*")
          ? patterns.filter((item) => item !== "*")
          : ["*", ...patterns],
      );
      return;
    }
    const pattern = option.value;
    onPatternsChange(
      patterns.includes(pattern)
        ? patterns.filter((item) => item !== pattern)
        : [...patterns, pattern],
    );
  };

  const handleValueChange = (nextItems: AsyncAutocompleteOption[]) => {
    onPatternsChange(nextItems.map((item) => item.value));
  };

  const handleQueryChange = (value: string) => {
    if (!value.includes(",")) {
      setQuery(value);
      return;
    }
    onPatternsChange(addGatewayPatterns(patterns, value));
    setQuery("");
  };

  const handleEditItem = (item: AsyncAutocompleteOption) => {
    const remaining = patterns.filter((candidate) => candidate !== item.value);
    onPatternsChange(
      query.trim() ? addGatewayPatterns(remaining, query) : remaining,
    );
    setQuery(item.value);
  };

  const handleBlur = (currentQuery: string) => {
    if (currentQuery.trim()) {
      onPatternsChange(addGatewayPatterns(patterns, currentQuery));
    }
    setQuery("");
    onBlur();
  };

  const notice =
    unavailableServerNames.length > 0 ? (
      <UnavailableServerToolsNotice serverNames={unavailableServerNames} />
    ) : undefined;

  return (
    <AsyncAutocompleteInput
      aria-label={label}
      aria-describedby={describedById}
      name={name}
      value={selectedItems}
      options={options}
      onValueChange={handleValueChange}
      onOptionSelect={handleOptionSelect}
      search={{ value: query, onValueChange: handleQueryChange }}
      loading={isCatalogLoading ? { message: "Loading tools…" } : undefined}
      notice={notice}
      placeholder="Add servers, tools or patterns"
      emptyMessage="No matching servers or tools."
      onEditItem={handleEditItem}
      onBlur={handleBlur}
      inputRef={inputRef}
    />
  );
}

function UnavailableServerToolsNotice({
  serverNames,
}: {
  serverNames: readonly string[];
}) {
  const firstServer = serverNames[0] ?? "server";
  const title =
    serverNames.length === 1
      ? `Couldn't list tools for ${firstServer}`
      : `Couldn't list tools for ${serverNames.length} servers`;
  const body =
    serverNames.length === 1
      ? `Connect or check authentication for ${firstServer} to browse its tools. You can still add patterns like ${firstServer}:*.`
      : `Tools for ${serverNames.join(", ")} couldn't be listed. You can still add patterns like ${firstServer}:*.`;

  return (
    <Banner variant="info" title={title}>
      {body}
    </Banner>
  );
}

function toSuggestionIcon(
  suggestion: GatewayMcpToolPatternSuggestion,
): IconComponent {
  switch (suggestion.kind) {
    case "all-tools":
      return LayoutGrid;
    case "server":
      return Plug;
    case "tool":
      return Wrench;
    case "typed-pattern":
      return Hash;
  }
}

function isSuggestionChecked(
  pattern: string | null,
  patterns: readonly string[],
) {
  if (pattern !== null) return patterns.includes(pattern);
  return patterns.includes("*");
}
