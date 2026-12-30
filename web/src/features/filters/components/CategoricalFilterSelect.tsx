import { useId, useRef, useState, type ReactNode } from "react";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { rankFacetOptions } from "../lib/facet-display";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { cn } from "@/src/utils/tailwind";

export type CategoricalFilterSelectProps = {
  filterKey: string;
  loading?: boolean;
  options: string[];
  counts: Map<string, number>;
  showCounts?: boolean;
  displayByValue?: Map<string, string>;
  value: string[];
  onChange: (values: string[]) => void;
  onOnlyChange?: (value: string) => void;
  renderIcon?: (value: string) => ReactNode;
  renderOptionSuffix?: (value: string) => ReactNode;
  getOptionTitle?: (value: string, label: string) => string;
  operator?: "any of" | "all of" | "none of";
  onOperatorChange?: (operator: "any of" | "all of" | "none of") => void;
  tableName?: string;
  /** Rows sit 4px from the host's edge, as in a menu. The default suits the filter sidebar. */
  compact?: boolean;
};

// Values shown per facet before "Show more values" gates the rest.
const MAX_VISIBLE_OPTIONS = 12;
// Each "Show more values" click reveals this many additional values.
const SHOW_MORE_INCREMENT = 50;

// Shared checkbox selector. Search and pagination reset when its host closes.
export function CategoricalFilterSelect({
  filterKey,
  loading,
  options,
  counts,
  showCounts = true,
  displayByValue,
  value,
  onChange,
  onOnlyChange,
  renderIcon,
  renderOptionSuffix,
  getOptionTitle,
  operator,
  onOperatorChange,
  tableName = "data",
  compact = false,
}: CategoricalFilterSelectProps) {
  const id = useId();
  // "Show more values" reveals the next PORTION (it does what it says — not
  // expand-everything: value lists can run to 1000+ user IDs); "Show fewer
  // values" collapses back to the cap. Resets by unmounting on collapse.
  const [visibleCount, setVisibleCount] = useState(MAX_VISIBLE_OPTIONS);
  const handleShowFewerValues = () => {
    setVisibleCount(MAX_VISIBLE_OPTIONS);
  };
  const handleShowMoreValues = () => {
    setVisibleCount((current) => current + SHOW_MORE_INCREMENT);
  };
  const [searchQuery, setSearchQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [focusedOptions, setFocusedOptions] = useState<string[] | null>(null);
  const visibleOptionValues = Array.from(
    new Set([...options, ...value.filter((option) => option.length > 0)]),
  );
  const showSearch =
    visibleOptionValues.length > MAX_VISIBLE_OPTIONS || searchQuery !== "";
  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    setFocusedOptions(null);
  };

  // Filter options by search query (raw value and display label), ranked the
  // way the search bar ranks its completions: prefix matches before
  // substring matches, instead of plain unordered substring filtering.
  const filteredOptions = searchQuery
    ? rankFacetOptions(visibleOptionValues, searchQuery, displayByValue)
    : visibleOptionValues;

  // Rows keep their order. Applied values below the cap stay listed after
  // it, at most MAX_VISIBLE_OPTIONS of them, so a collapsed list still shows
  // what it filters on: checked values for positive filters, unchecked ones
  // for exclusions. While searching, rankFacetOptions owns the list.
  const selectedSet = new Set(value);
  const isApplied = (option: string) =>
    operator === "none of" ? !selectedSet.has(option) : selectedSet.has(option);
  const keepsAppliedListed =
    !searchQuery &&
    value.length > 0 &&
    value.length < visibleOptionValues.length;
  const appliedBelowCap = keepsAppliedListed
    ? filteredOptions
        .slice(visibleCount)
        .filter(isApplied)
        .slice(0, MAX_VISIBLE_OPTIONS)
    : [];
  const listedOptions = [
    ...filteredOptions.slice(0, visibleCount),
    ...appliedBelowCap,
  ];

  // Keep visible rows in place while a row has focus. Incoming options still
  // join the bounded list.
  const focusedOptionSet = new Set(focusedOptions);
  const visibleOptions =
    focusedOptions === null
      ? listedOptions
      : [
          ...focusedOptions,
          ...listedOptions.filter((option) => !focusedOptionSet.has(option)),
        ].slice(0, Math.max(visibleCount, focusedOptions.length));
  const visibleOptionSet = new Set(visibleOptions);
  const canShowMore = filteredOptions.some(
    (option) => !visibleOptionSet.has(option),
  );
  const canShowFewer = visibleCount > MAX_VISIBLE_OPTIONS;

  const renderOption = (option: string) => {
    const displayLabel = displayByValue?.get(option) ?? option;
    return (
      <FilterValueCheckbox
        key={option}
        id={`${id}-${filterKey}-${option}`}
        label={displayLabel}
        title={getOptionTitle?.(option, displayLabel)}
        icon={renderIcon?.(option)}
        suffix={renderOptionSuffix?.(option)}
        count={showCounts ? counts.get(option) || 0 : null}
        checked={value.includes(option)}
        onCheckedChange={(checked) => {
          const newValues = checked
            ? [...value, option]
            : value.filter((v: string) => v !== option);
          onChange(newValues);
        }}
        onLabelClick={onOnlyChange ? () => onOnlyChange(option) : undefined}
        compact={compact}
        onFocusChange={(focused) =>
          setFocusedOptions(focused ? visibleOptions : null)
        }
        totalSelected={value.length}
      />
    );
  };

  return (
    <div
      className={cn("ph-no-capture", compact ? "px-1" : "px-3")}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          (event.key !== "ArrowDown" && event.key !== "ArrowUp") ||
          !(event.target instanceof HTMLElement)
        )
          return;

        const checkboxes = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            '[role="checkbox"]:not([disabled])',
          ),
        );
        if (event.target === searchRef.current) {
          if (event.key === "ArrowDown" && checkboxes.length > 0) {
            event.preventDefault();
            checkboxes[0].focus();
          }
          return;
        }

        const index = checkboxes.indexOf(event.target);
        if (index === -1) return;
        event.preventDefault();
        if (event.key === "ArrowUp" && index === 0 && searchRef.current) {
          searchRef.current.focus();
          return;
        }
        const nextIndex =
          event.key === "ArrowDown"
            ? Math.min(index + 1, checkboxes.length - 1)
            : Math.max(index - 1, 0);
        checkboxes[nextIndex]?.focus();
      }}
    >
      {/* Array columns support any-of, all-of, and exclusion matching. */}
      {onOperatorChange && (
        <div className={cn("mb-2", compact && "px-2")}>
          <Tabs
            value={operator ?? "any of"}
            onValueChange={(newOperator) =>
              onOperatorChange(newOperator as "any of" | "all of" | "none of")
            }
          >
            <Tabs.List variant="inset" layout="full" size="sm">
              <Tabs.Trigger value="any of" label="Any of" />
              <Tabs.Trigger value="all of" label="All of" />
              {/* An empty selection has nothing to exclude. */}
              <Tooltip
                label={
                  operator === undefined
                    ? "Nothing to exclude yet — uncheck a value to exclude it, or select values first."
                    : "Exclude the unchecked values"
                }
              >
                {({ getTriggerProps }) => (
                  <span {...getTriggerProps()} className="w-full min-w-0">
                    <Tabs.Trigger
                      value="none of"
                      disabled={operator === undefined}
                      label="None of"
                    />
                  </span>
                )}
              </Tooltip>
            </Tabs.List>
          </Tabs>
        </div>
      )}

      {/* Loading / Empty / Options */}
      {loading && (
        <>
          {[1, 2].map((i) => (
            <div key={i} className="relative flex items-center">
              <div className="flex min-w-0 flex-1 items-center rounded-md px-2 py-0.5">
                <div className="bg-skeleton h-3.5 w-3.5 rounded-xs" />
                <div className="flex min-w-0 flex-1 items-center pr-1 pl-2">
                  <div className="bg-skeleton h-3 w-24 rounded-md" />
                  <div className="bg-skeleton ml-auto h-3 w-8 rounded-md" />
                </div>
              </div>
            </div>
          ))}
        </>
      )}
      {!loading && visibleOptionValues.length === 0 && (
        // Same left edge as the option labels: row pl-1 + checkbox slot
        // size-6 + label pl-0.5.
        <div
          className={cn(
            "text-muted-foreground py-1 pr-2 text-xs",
            compact ? "pl-2" : "pl-7.5",
          )}
        >
          {emptyFacetContent(filterKey, tableName)}
        </div>
      )}
      {!loading && visibleOptionValues.length > 0 && (
        <>
          {showSearch && (
            <div className={cn("mb-2", compact && "px-2")}>
              <SearchInput
                ref={searchRef}
                placeholder="Filter values"
                aria-label="Filter values"
                value={searchQuery}
                onChange={handleSearchChange}
                onSubmit={handleSearchChange}
              />
            </div>
          )}

          {/* Checkbox list */}
          {filteredOptions.length === 0 ? (
            <div className="text-muted-foreground py-1 text-center text-sm">
              No matches found
            </div>
          ) : (
            <>
              {visibleOptions.map(renderOption)}
              {(canShowMore || canShowFewer) && (
                <div className="mt-1 flex flex-col items-start gap-1 py-1 pl-2">
                  {canShowFewer && (
                    <span className="inline-flex text-xs">
                      <InlineButton
                        text="Show fewer values"
                        onClick={handleShowFewerValues}
                      />
                    </span>
                  )}
                  {canShowMore && (
                    <span className="inline-flex text-xs">
                      <InlineButton
                        text="Show more values"
                        onClick={handleShowMoreValues}
                      />
                    </span>
                  )}
                </div>
              )}
            </>
          )}
          {filterKey === "environment" &&
          visibleOptionValues.length === 1 &&
          visibleOptionValues[0]?.toLowerCase() === "default" ? (
            <div className="text-muted-foreground mt-2 px-2 text-xs">
              <a
                href="https://langfuse.com/docs/observability/features/environments"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-foreground underline"
              >
                Add environments
              </a>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

interface FilterValueCheckboxProps {
  id: string;
  label: string;
  title?: string;
  icon?: ReactNode;
  suffix?: ReactNode;
  count: number | null;
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  onLabelClick?: () => void; // For "only this" behavior
  onFocusChange: (focused: boolean) => void;
  totalSelected?: number;
  compact?: boolean;
}

function FilterValueCheckbox({
  id,
  label,
  title,
  icon,
  suffix,
  count,
  checked = false,
  onCheckedChange,
  onLabelClick,
  onFocusChange,
  compact = false,
  totalSelected,
}: FilterValueCheckboxProps) {
  // Show "All" when clicking would reverse selection (only one item selected)
  const labelText = checked && totalSelected === 1 ? "All" : "Only";

  // Display placeholder for empty strings to ensure clickable area
  const displayLabel = label === "" ? "(empty)" : label;
  const displayTitle = title ?? (label === "" ? "(empty)" : label);
  const labelContent = (
    <>
      {icon ? <span className="mr-2">{icon}</span> : null}
      <span
        className={cn(
          "text-foreground-secondary min-w-0 truncate text-xs",
          !suffix && "flex-1",
          label === "" && "text-muted-foreground italic",
        )}
        title={displayTitle}
      >
        {displayLabel}
      </span>
      {suffix ? <span className="shrink-0 pl-1">{suffix}</span> : null}
      {onLabelClick && (
        <span className="text-muted-foreground hidden shrink-0 pl-1 text-xs whitespace-nowrap group-hover/label:block group-focus-visible/label:block">
          {labelText}
        </span>
      )}
      {count !== null && count > 0 ? (
        <span className="text-muted-foreground ml-auto w-7 shrink-0 pl-1 text-right text-xs">
          {formatNumber(count, {
            notation: "compact",
            maximumFractionDigits: 0,
          })}
        </span>
      ) : null}
    </>
  );

  return (
    <div
      className="relative flex items-center"
      onFocus={() => onFocusChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          onFocusChange(false);
      }}
    >
      {/* One hover tint for the whole row, same inset as the header box above. */}
      <div
        className={cn(
          "hover:bg-accent flex min-h-6 min-w-0 flex-1 items-center rounded-md transition-colors",
          compact ? "px-1" : "pr-2 pl-1",
        )}
      >
        <label
          htmlFor={id}
          className="flex size-6 shrink-0 cursor-pointer items-center justify-center"
        >
          <Checkbox
            id={id}
            aria-label={displayLabel}
            checked={checked}
            onCheckedChange={onCheckedChange}
          />
        </label>

        {onLabelClick ? (
          <button
            type="button"
            className="group/label focus-visible:ring-ring flex min-h-6 min-w-0 flex-1 cursor-pointer items-center self-stretch rounded-sm pr-1 pl-0.5 text-left focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed"
            aria-label={
              labelText === "All"
                ? "Select all values"
                : `Select only ${displayLabel}`
            }
            onClick={onLabelClick}
          >
            {labelContent}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center self-stretch pr-1 pl-0.5">
            {labelContent}
          </div>
        )}
      </div>
    </div>
  );
}

function emptyFacetContent(filterKey: string, tableName: string): ReactNode {
  if (filterKey === "sessionId")
    return (
      <span>
        Sessions group {tableName} together, which is useful for tracing
        multi-step workflows.{" "}
        <a
          href="https://langfuse.com/docs/observability/features/sessions"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-foreground underline"
        >
          See docs
        </a>{" "}
        to learn how to add sessions to your {tableName}.
      </span>
    );
  if (filterKey === "tags")
    return (
      <span>
        Tags let you filter {tableName} according to custom categories (e.g.
        feature flags).{" "}
        <a
          href="https://langfuse.com/docs/observability/features/tags"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-foreground underline"
        >
          See docs
        </a>{" "}
        to learn how to add tags to your {tableName}.
      </span>
    );
  return "No options found";
}
