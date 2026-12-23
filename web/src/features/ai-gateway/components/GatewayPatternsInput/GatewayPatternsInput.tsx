import { useMemo, useState, type Ref } from "react";
import type { IconComponent } from "@langfuse/icons";

import {
  AsyncAutocompleteInput,
  type AsyncAutocompleteNotice,
  type AsyncAutocompleteOption,
} from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import {
  describeGatewayWordMatch,
  type GatewayPatternNouns,
} from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayWordMatch";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";

const ALL_ITEMS_VALUE = "__all_gateway_items__";

export type GatewayPatternSuggestionOption = {
  /** Pattern string to add, or `null` for the "All ..." sentinel option. */
  pattern: string | null;
  icon: IconComponent;
};

export type GatewayPatternsInputProps = {
  label: string;
  describedById: string | undefined;
  name: string;
  patterns: string[];
  allLabel: string;
  placeholder: string;
  emptyMessage: string;
  /** True when empty patterns mean all items (API keys); false when `*` must be explicit (policies). */
  emptyRepresentsAll?: boolean;
  /** See `toTypedGatewayPattern`. */
  matchItemNameOnly?: boolean;
  nouns: GatewayPatternNouns;
  getSuggestions: (query: string) => GatewayPatternSuggestionOption[];
  loadingMessage?: string;
  notice?: AsyncAutocompleteNotice;
  onQueryChange?: (query: string) => void;
  onPatternsChange: (patterns: string[]) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLInputElement>;
};

/**
 * Shared glob/exclude pattern chip input with inline autocomplete, used by
 * model access policies, API key model narrowing, and MCP access policies.
 */
export function GatewayPatternsInput({
  label,
  describedById,
  name,
  patterns,
  allLabel,
  placeholder,
  emptyMessage,
  emptyRepresentsAll = false,
  matchItemNameOnly = false,
  nouns,
  getSuggestions,
  loadingMessage,
  notice,
  onQueryChange,
  onPatternsChange,
  onBlur,
  inputRef,
}: GatewayPatternsInputProps) {
  const [query, setQuery] = useState("");
  const [editedPattern, setEditedPattern] = useState<string | null>(null);
  const typedPatternOptions = { matchItemNameOnly, editedPattern };
  const isUnchangedEdit =
    editedPattern !== null && query.trim() === editedPattern;

  const resetQuery = () => {
    setQuery("");
    setEditedPattern(null);
  };

  const selectedItems = useMemo<AsyncAutocompleteOption[]>(
    () =>
      patterns.map((pattern) => {
        if (pattern === "*") {
          return {
            value: pattern,
            label: allLabel,
            title: describeGatewayPattern(pattern, nouns),
          };
        }
        const wordLabel = toWordLabel(pattern, nouns);
        if (wordLabel !== null) {
          return {
            value: pattern,
            label: wordLabel,
            title: describeGatewayPattern(pattern, nouns),
          };
        }
        const isExclude = pattern.startsWith("-");
        return {
          value: pattern,
          label: isExclude ? pattern.slice(1) : pattern,
          title: describeGatewayPattern(pattern, nouns),
          strikethrough: isExclude,
        };
      }),
    [patterns, allLabel, nouns],
  );

  const options = useMemo<AsyncAutocompleteOption[]>(() => {
    const suggestions = getSuggestions(query);
    const [first] = suggestions;
    // Enter picks the first option, so an unchanged edit must offer the original pattern first.
    const ordered =
      isUnchangedEdit && editedPattern !== "*" && first
        ? [
            { pattern: editedPattern, icon: first.icon },
            ...suggestions.filter(({ pattern }) => pattern !== editedPattern),
          ]
        : suggestions;
    return ordered.map(({ pattern, icon }) => {
      const wordLabel = pattern === null ? null : toWordLabel(pattern, nouns);
      return {
        value: pattern ?? ALL_ITEMS_VALUE,
        label: wordLabel ?? pattern ?? allLabel,
        secondaryLabel: wordLabel === null ? undefined : (pattern ?? undefined),
        icon,
        mono: pattern !== null && wordLabel === null,
        checked: isSuggestionChecked(pattern, patterns, emptyRepresentsAll),
      };
    });
  }, [
    query,
    getSuggestions,
    allLabel,
    nouns,
    patterns,
    emptyRepresentsAll,
    isUnchangedEdit,
    editedPattern,
  ]);

  const handleOptionSelect = (option: AsyncAutocompleteOption) => {
    resetQuery();
    if (option.value === ALL_ITEMS_VALUE) {
      if (emptyRepresentsAll) {
        onPatternsChange([]);
      } else {
        onPatternsChange(
          patterns.includes("*")
            ? patterns.filter((item) => item !== "*")
            : ["*", ...patterns],
        );
      }
      return;
    }
    const pattern = option.value;
    const lowerPattern = pattern.toLowerCase();
    const alreadySelected = patterns.some(
      (item) => item.toLowerCase() === lowerPattern,
    );
    onPatternsChange(
      alreadySelected
        ? patterns.filter((item) => item.toLowerCase() !== lowerPattern)
        : [...patterns, pattern],
    );
  };

  const handleValueChange = (nextItems: AsyncAutocompleteOption[]) => {
    onPatternsChange(nextItems.map((item) => item.value));
  };

  const handleQueryChange = (value: string) => {
    if (!value.includes(",")) {
      setQuery(value);
      onQueryChange?.(value);
      return;
    }
    onPatternsChange(addGatewayPatterns(patterns, value, typedPatternOptions));
    resetQuery();
    onQueryChange?.("");
  };

  const handleEditItem = (item: AsyncAutocompleteOption) => {
    const remaining = patterns.filter((candidate) => candidate !== item.value);
    onPatternsChange(
      query.trim()
        ? addGatewayPatterns(remaining, query, typedPatternOptions)
        : remaining,
    );
    setQuery(item.value);
    setEditedPattern(item.value);
  };

  const handleBlur = (currentQuery: string) => {
    if (currentQuery.trim()) {
      onPatternsChange(
        addGatewayPatterns(patterns, currentQuery, typedPatternOptions),
      );
    }
    resetQuery();
    onBlur();
  };

  const handleClear = () => {
    onPatternsChange([]);
    resetQuery();
  };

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
      loading={loadingMessage ? { message: loadingMessage } : undefined}
      notice={notice}
      placeholder={placeholder}
      emptyMessage={emptyMessage}
      emptyTag={
        emptyRepresentsAll
          ? { label: allLabel, onRemove: handleClear }
          : undefined
      }
      onEditItem={handleEditItem}
      onBlur={handleBlur}
      inputRef={inputRef}
    />
  );
}

function toWordLabel(pattern: string, nouns: GatewayPatternNouns) {
  const match = describeGatewayWordMatch(pattern, nouns);
  if (match === null) return null;
  return pattern.startsWith("-")
    ? `Exclude: ${match}`
    : `${match.charAt(0).toUpperCase()}${match.slice(1)}`;
}

function isSuggestionChecked(
  pattern: string | null,
  patterns: readonly string[],
  emptyRepresentsAll: boolean,
) {
  if (pattern !== null) {
    const lowerPattern = pattern.toLowerCase();
    return patterns.some((item) => item.toLowerCase() === lowerPattern);
  }
  if (emptyRepresentsAll) return patterns.length === 0;
  return patterns.includes("*");
}

function addGatewayPatterns(
  patterns: readonly string[],
  draft: string,
  options: { matchItemNameOnly: boolean; editedPattern: string | null },
): string[] {
  const seen = new Set(patterns.map((pattern) => pattern.toLowerCase()));
  const next = [...patterns];
  for (const text of draft.split(",")) {
    const pattern = toTypedGatewayPattern(text, options);
    if (pattern === null) continue;
    const lower = pattern.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    next.push(pattern);
  }
  return next;
}
