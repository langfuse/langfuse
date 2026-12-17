import { operatorSelectValue } from "@/src/utils/filterOperators/operatorSelectValue";
import { parseOperatorSelectValue } from "@/src/utils/filterOperators/parseOperatorSelectValue";
import { OperatorValueRow } from "@/src/components/table/OperatorValueRow";
import { textAndNumericOperatorOptions } from "@/src/utils/filterOperators/textAndNumericOperatorOptions";
import { useId, useMemo, useRef, useState } from "react";
import { Button } from "@/src/components/ui/button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { MultiSelectInput } from "@/src/components/design-system/fields/MultiSelectInput/MultiSelectInput";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/src/components/ui/popover";
import { rankFacetOptions } from "@/src/features/filters/lib/facet-display";
import {
  isStringPresenceOperator,
  numericRowText,
  parseNumericEntryValue,
} from "@/src/features/filters/lib/sidebar-filter-actions";
import { Plus, X } from "@langfuse/icons";
import { cn } from "@/src/utils/tailwind";
import type {
  KeyScoreLevels,
  KeyValueFilterEntry,
  NumericKeyValueFilterEntry,
  BooleanKeyValueFilterEntry,
  StringKeyValueFilterEntry,
} from "@/src/features/filters/hooks/useSidebarFilterState";

type KeyValueFilterBuilderProps =
  | {
      mode: "categorical";
      keyOptions?: string[];
      keyLevels?: KeyScoreLevels;
      availableValues: Record<string, string[]>;
      displayByKeyValue?: Record<string, Record<string, string>>;
      activeFilters: KeyValueFilterEntry[];
      onChange: (filters: KeyValueFilterEntry[]) => void;
      keyPlaceholder?: string;
    }
  | {
      mode: "numeric";
      keyOptions?: string[];
      keyLevels?: KeyScoreLevels;
      activeFilters: NumericKeyValueFilterEntry[];
      onChange: (filters: NumericKeyValueFilterEntry[]) => void;
      keyPlaceholder?: string;
    }
  | {
      mode: "boolean";
      keyOptions?: string[];
      keyLevels?: KeyScoreLevels;
      activeFilters: BooleanKeyValueFilterEntry[];
      onChange: (filters: BooleanKeyValueFilterEntry[]) => void;
      keyPlaceholder?: string;
    }
  | {
      mode: "string";
      keyOptions?: string[];
      keyLevels?: KeyScoreLevels;
      /** Offered key → display-only type hint, shown beside the key option. */
      keyDetails?: Record<string, string>;
      /** Offered key → its observed values, suggested under the value input. */
      valueOptions?: Record<string, string[]>;
      /** Also offers numeric comparison operators (`valueType: "number"` rows). */
      numericValues?: boolean;
      activeFilters: StringKeyValueFilterEntry[];
      onChange: (filters: StringKeyValueFilterEntry[]) => void;
      keyPlaceholder?: string;
    };

type KeyedFilterEntry =
  | KeyValueFilterEntry
  | NumericKeyValueFilterEntry
  | BooleanKeyValueFilterEntry
  | StringKeyValueFilterEntry;

// `label` is the short form the closed dropdown shows; `secondaryLabel` spells
// it out in the open list.
const NUMERIC_OPERATOR_OPTIONS = [
  { value: "=", label: "=", secondaryLabel: "equals" },
  { value: ">", label: ">", secondaryLabel: "greater than" },
  { value: "<", label: "<", secondaryLabel: "less than" },
  { value: ">=", label: "≥", secondaryLabel: "greater than or equals" },
  { value: "<=", label: "≤", secondaryLabel: "less than or equals" },
] as const;

const STRING_OPERATOR_OPTIONS = [
  { value: "=", label: "=", secondaryLabel: "equals" },
  { value: "contains", label: "contains" },
  {
    value: "does not contain",
    label: "excludes",
    secondaryLabel: "does not contain",
  },
  { value: "is set", label: "is set" },
  { value: "is not set", label: "is not set" },
] as const;

const BOOLEAN_OPERATOR_OPTIONS = [
  { value: "=", label: "=", secondaryLabel: "equals" },
  { value: "<>", label: "≠", secondaryLabel: "does not equal" },
] as const;

const CATEGORICAL_OPERATOR_OPTIONS = [
  { value: "any of", label: "any of" },
  { value: "none of", label: "none of" },
];

type StringOperator = (typeof STRING_OPERATOR_OPTIONS)[number]["value"];
type NumericOperator = (typeof NUMERIC_OPERATOR_OPTIONS)[number]["value"];

/** @internal */
export const stringRowOperatorOptions = (numericValues: boolean) =>
  numericValues
    ? textAndNumericOperatorOptions(
        STRING_OPERATOR_OPTIONS,
        NUMERIC_OPERATOR_OPTIONS,
        true,
      )
    : STRING_OPERATOR_OPTIONS;

/**
 * "Expects a number" for a numeric row whose text is not a finite number
 * (`abc`, see parseNumericEntryValue); undefined
 * for a text row or a blank value, which is a plain draft.
 */
const numericRowError = (
  filter: StringKeyValueFilterEntry,
  text: string,
): string | undefined =>
  filter.valueType === "number" &&
  text.trim() !== "" &&
  parseNumericEntryValue(text) === null
    ? "Expects a number"
    : undefined;

const stringRowOperatorValue = (filter: StringKeyValueFilterEntry): string =>
  operatorSelectValue(filter.valueType === "number", filter.operator);

/**
 * The row fields a string facet's operator select value sets, e.g.
 * `number:>` → `{ valueType: "number", operator: ">" }`, `contains` →
 * `{ valueType: undefined, operator: "contains" }`. Presence operators also
 * clear the value, so no stale string is persisted alongside `is set`.
 */
const stringRowOperatorUpdate = (
  value: string,
): Partial<StringKeyValueFilterEntry> => {
  const { numeric, operator } = parseOperatorSelectValue(value);
  if (numeric) {
    return { valueType: "number", operator: operator as NumericOperator };
  }
  const stringOperator = operator as StringOperator;
  return {
    valueType: undefined,
    operator: stringOperator,
    ...(isStringPresenceOperator(stringOperator) ? { value: "" } : {}),
  };
};
const BOOLEAN_VALUE_OPTIONS = [
  { value: "true", label: "true" },
  { value: "false", label: "false" },
];

// Enough to recognise what is available without turning the facet into a
// scroll surface.
const MAX_SUGGESTIONS = 10;

const blankStringRow = (): StringKeyValueFilterEntry => ({
  key: "",
  operator: "=",
  value: "",
});

/**
 * Free-text input that offers observed values underneath — the sidebar half of
 * the unified metadata suggestions (LFE-11030). Suggestions, not an
 * enumeration: metadata keys and values are unbounded and the observed map only
 * covers rows already loaded, so typing always wins and a picked row merely
 * fills the input. Ranked with the search bar's own `filterRank` so both
 * surfaces order identically.
 */
function SuggestingInput({
  value,
  onChange,
  suggestions,
  details,
  placeholder,
  disabled,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  /** Suggestion → display-only hint shown at the row's right edge. */
  details?: Record<string, string>;
  placeholder: string;
  disabled?: boolean;
  /** Why `value` cannot apply. Shown once the user leaves the input or
   *  presses Enter, hidden again while they edit it. */
  error?: string;
}) {
  const listId = useId();
  const errorId = useId();
  // True from blur or Enter until the next edit, so a half-typed `-` or `2.`
  // is not flagged while the user is still typing.
  const [settled, setSettled] = useState(false);
  const shownError = settled ? error : undefined;
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  // True from focus until the next edit. A value that already equals a
  // suggestion is a committed value being replaced, not a search prefix, so
  // the other suggestions stay available until the user types.
  const [replacing, setReplacing] = useState(false);
  // The press that opens a committed value selects its text. A later press,
  // while that list is already open, leaves the caret where the click landed.
  const selectOnRelease = useRef(false);

  const ranked = useMemo(() => {
    // Drop an exact match: re-offering what is already in the field covers it
    // with a row that changes nothing when picked. While replacing, rank
    // against an empty query so a different value is reachable without
    // deleting the current text first. Once the user types, rank by that text
    // again — a fully typed suggestion stays hidden.
    const query = replacing && suggestions.includes(value) ? "" : value;
    return rankFacetOptions(
      suggestions.filter((s) => s !== value),
      query,
    ).slice(0, MAX_SUGGESTIONS);
  }, [suggestions, value, replacing]);
  const open = focused && !dismissed && ranked.length > 0;
  const active = open && activeIndex >= 0 ? ranked[activeIndex] : undefined;

  const accept = (suggestion: string) => {
    onChange(suggestion);
    setDismissed(true);
    setActiveIndex(-1);
  };

  // Escape dismisses the list, arrows cycle the highlight, Enter accepts the
  // highlighted suggestion or, with none, settles the value (shows `error`).
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && open) {
      // Stop here: the sidebar may live in a Sheet that also closes on Escape.
      event.stopPropagation();
      setDismissed(true);
      // Same reset as onBlur — a highlight kept across a dismissal would let a
      // later ArrowDown-then-Enter accept it without the user re-picking.
      setActiveIndex(-1);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setDismissed(false);
        return;
      }
      // Cycle through [-1 (nothing active), 0 … n-1] in both directions.
      const step = event.key === "ArrowDown" ? 1 : -1;
      const slots = ranked.length + 1;
      setActiveIndex((current) => ((current + 1 + step + slots) % slots) - 1);
      return;
    }
    if (event.key === "Enter") {
      if (active !== undefined) {
        event.preventDefault();
        accept(active);
        return;
      }
      setSettled(true);
    }
  };

  return (
    <>
      <Popover open={open}>
        <PopoverAnchor asChild>
          {/* The field's input does not accept pointer handlers. A picked
            suggestion dismisses the list without blurring, so a later press
            on the same field has to open it again. Focus alone does not:
            the input never lost focus. */}
          <span
            className="block w-full"
            onMouseDown={() => {
              selectOnRelease.current = !focused || dismissed;
              setDismissed(false);
              setReplacing(true);
              // Ranking changes when this press starts a replace. A highlight
              // from the previous query would otherwise point at a different row.
              setActiveIndex(-1);
            }}
            onMouseUp={(e) => {
              // Select a committed suggestion so the next character replaces it
              // instead of appending. A partial query is left unselected so
              // typing continues the search. mouseup, not mousedown: the click
              // would otherwise put the caret back. A press into an already
              // open list does not select, so the caret stays put.
              const input = e.currentTarget.querySelector("input");
              if (
                selectOnRelease.current &&
                input &&
                value.length > 0 &&
                suggestions.includes(value)
              ) {
                input.select();
              }
              selectOnRelease.current = false;
            }}
          >
            <Input
              type="text"
              placeholder={placeholder}
              value={value}
              onChange={(e) => {
                onChange(e.target.value);
                setReplacing(false);
                setDismissed(false);
                setActiveIndex(-1);
                setSettled(false);
              }}
              onFocus={(e) => {
                setFocused(true);
                setReplacing(true);
                if (value.length > 0 && suggestions.includes(value)) {
                  e.currentTarget.select();
                }
              }}
              // Blur resets the whole interaction, not just focus: a stale
              // `activeIndex` would let the next Enter accept a highlight the
              // user never made, and a stale `dismissed` would survive into
              // whichever row React reuses this index-keyed instance for after
              // a row is deleted.
              onBlur={() => {
                setFocused(false);
                setDismissed(false);
                setActiveIndex(-1);
                setReplacing(false);
                setSettled(true);
              }}
              onKeyDown={handleKeyDown}
              disabled={disabled}
              error={shownError !== undefined}
              aria-invalid={shownError !== undefined}
              aria-describedby={shownError !== undefined ? errorId : undefined}
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-activedescendant={
                active !== undefined ? `${listId}-${activeIndex}` : undefined
              }
            />
          </span>
        </PopoverAnchor>
        <PopoverContent
          // Suggestions read as an extension of the input, so they match its
          // width instead of the popover default's 18rem floor.
          className="ph-no-capture w-(--radix-popover-trigger-width) min-w-0 p-1"
          align="start"
          // Focus stays in the input — this is a suggestion list, not a dialog.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <div id={listId} role="listbox">
            {ranked.map((suggestion, i) => (
              <button
                key={suggestion}
                id={`${listId}-${i}`}
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm",
                  i === activeIndex ? "bg-accent" : "hover:bg-accent",
                )}
                title={suggestion}
                // mousedown, not click: the input must not blur before we apply.
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(suggestion);
                }}
              >
                <span className="min-w-0 flex-1 truncate" title={suggestion}>
                  {suggestion}
                </span>
                {details?.[suggestion] && (
                  <span className="text-muted-foreground shrink-0 text-xs">
                    {details[suggestion]}
                  </span>
                )}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      {shownError !== undefined && (
        <FormError id={errorId} message={shownError} />
      )}
    </>
  );
}

/**
 * Rows of key/operator/value conditions for one keyed facet (metadata,
 * scores). Complete rows go to `onChange`; incomplete ones (no key, no value,
 * a numeric value that is not a number) stay local drafts.
 */
export function KeyValueFilterBuilder(props: KeyValueFilterBuilderProps) {
  const {
    mode,
    keyOptions,
    keyLevels,
    activeFilters,
    keyPlaceholder = "Key",
  } = props;
  const availableValues = mode === "categorical" ? props.availableValues : {};
  const displayByKeyValue =
    mode === "categorical" ? props.displayByKeyValue : undefined;
  const keyDetails = mode === "string" ? props.keyDetails : undefined;
  const valueOptions = mode === "string" ? props.valueOptions : undefined;
  const numericValues = mode === "string" && props.numericValues === true;

  // Applied rows belong to the parent; only incomplete edits stay local.
  const [draftFilters, setDraftFilters] = useState<
    { index: number; filter: KeyedFilterEntry }[]
  >([]);
  // Numeric rows round-trip through a number (`"2."` comes back as `"2"`), so
  // the typed text per row index is kept for the input (`numericRowText`).
  const [typedNumbers, setTypedNumbers] = useState<Record<number, string>>({});
  // String metadata is edited in place. An empty facet starts on one blank
  // row so the first condition does not require a click. Numeric, boolean,
  // and categorical facets stay click-to-add.
  const implicitBlankRow =
    mode === "string" &&
    activeFilters.length === 0 &&
    draftFilters.length === 0;
  const drafts = implicitBlankRow
    ? [{ index: 0, filter: blankStringRow() }]
    : draftFilters;
  const localFilters: KeyedFilterEntry[] = [...activeFilters];
  for (const draft of drafts) {
    localFilters.splice(draft.index, 0, draft.filter);
  }

  const isComplete = (filter: KeyedFilterEntry): boolean => {
    if (!filter.key) return false;
    // Presence rows (`is set` / `is not set`) need no value to be applied.
    if (isStringPresenceOperator(filter.operator)) return true;
    if (Array.isArray(filter.value)) return filter.value.length > 0;
    if ("valueType" in filter && filter.valueType === "number") {
      return parseNumericEntryValue(filter.value) !== null;
    }
    if (typeof filter.value === "string") return filter.value.trim() !== "";
    return true;
  };

  const updateFilters = (filters: KeyedFilterEntry[]) => {
    setDraftFilters(
      filters.flatMap((filter, index) =>
        isComplete(filter) ? [] : [{ index, filter }],
      ),
    );
    const completeFilters = filters.filter(isComplete);
    if (props.mode === "categorical") {
      props.onChange(completeFilters as KeyValueFilterEntry[]);
    } else if (props.mode === "numeric") {
      props.onChange(completeFilters as NumericKeyValueFilterEntry[]);
    } else if (props.mode === "boolean") {
      props.onChange(completeFilters as BooleanKeyValueFilterEntry[]);
    } else {
      props.onChange(completeFilters as StringKeyValueFilterEntry[]);
    }
  };

  const handleFilterChange = (
    index: number,
    updates:
      | Partial<KeyValueFilterEntry>
      | Partial<NumericKeyValueFilterEntry>
      | Partial<BooleanKeyValueFilterEntry>
      | Partial<StringKeyValueFilterEntry>,
  ) => {
    const filters = [...localFilters];
    filters[index] = { ...filters[index], ...updates } as KeyedFilterEntry;
    updateFilters(filters);
  };

  const handleAddFilter = () => {
    // Persist the implicit blank row before appending, or the click replaces
    // it with a single new draft.
    const base = implicitBlankRow
      ? [{ index: 0, filter: blankStringRow() }]
      : draftFilters;
    const newFilter: KeyedFilterEntry =
      mode === "categorical"
        ? { key: "", operator: "any of", value: [] }
        : blankStringRow();
    setDraftFilters([
      ...base,
      {
        index: localFilters.length,
        filter: newFilter,
      },
    ]);
  };

  const handleRemoveFilter = (index: number) => {
    setTypedNumbers({});
    updateFilters(localFilters.filter((_, i) => i !== index));
  };

  return (
    <div className="ph-no-capture flex flex-col gap-4 px-3 py-1">
      {/* Filter rows */}
      {localFilters.map((filter, index) => {
        const isNumericRow =
          "valueType" in filter && filter.valueType === "number";
        // The string facet's value input text (the typed text on a numeric row).
        const valueText = isNumericRow
          ? numericRowText(filter.value, typedNumbers[index])
          : (filter.value as string);
        const availableValuesForKey = filter.key
          ? (availableValues[filter.key] ?? [])
          : [];
        const mergedKeyOptions = Array.from(
          new Set(
            [
              ...(keyOptions ?? []),
              ...localFilters.map((item) => item.key),
            ].filter((value) => value.length > 0),
          ),
        );
        // Free-text keys with suggestions where the key space is open-ended
        // (metadata); a pick-only combobox where the backend enumerates it
        // (score names) — offering an observed metadata key must never take
        // away typing one the store has not seen (LFE-11030).
        const suggestKeys = mode === "string";
        // Gate on the OFFERED keys, never on mergedKeyOptions: that folds in the
        // live-typed row keys, so a facet with nothing enumerated would flip
        // from free text to pick-only after the first keystroke and trap the
        // user at one character.
        const hasKeyOptions = !suggestKeys && (keyOptions?.length ?? 0) > 0;

        return (
          <div
            key={index}
            className="flex flex-col gap-2 border-b pb-3 last:border-b-0 last:pb-0"
          >
            {/* Key input and delete button row */}
            <div className="flex items-center gap-2">
              {hasKeyOptions ? (
                <div className="min-w-0 flex-1">
                  <SelectInput
                    value={filter.key}
                    placeholder={keyPlaceholder}
                    search={{ placeholder: "Search keys..." }}
                    emptyMessage="No keys found."
                    options={mergedKeyOptions.map((option) => ({
                      value: option,
                      label: option,
                      badges: keyLevels?.[option]?.map((level) => {
                        const label =
                          level === "trace" ? "Trace" : "Observation";
                        const color =
                          level === "trace"
                            ? ("violet" as const)
                            : ("blue" as const);
                        return {
                          text: label,
                          title: `${label}-level score`,
                          color,
                        };
                      }),
                    }))}
                    onValueChange={(key) => handleFilterChange(index, { key })}
                  />
                </div>
              ) : (
                // Free-form key, with observed keys offered as suggestions.
                // Only the key changes — the row's value is preserved.
                <div className="min-w-0 flex-1">
                  <SuggestingInput
                    value={filter.key}
                    onChange={(key) => handleFilterChange(index, { key })}
                    suggestions={suggestKeys ? (keyOptions ?? []) : []}
                    details={keyDetails}
                    placeholder={keyPlaceholder}
                  />
                </div>
              )}

              {/* The sole blank row is the empty state. Removing it would
                  just bring the same row back. */}
              {implicitBlankRow ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleRemoveFilter(index)}
                  className="h-8 w-8 p-0"
                >
                  <X size="base" color="default" />
                </Button>
              )}
            </div>

            {mode === "categorical" && (
              <OperatorValueRow.Root>
                <OperatorValueRow.Operator>
                  <SelectInput
                    value={filter.operator}
                    options={CATEGORICAL_OPERATOR_OPTIONS}
                    placeholder="Operator"
                    aria-label="Operator"
                    onValueChange={(value) =>
                      handleFilterChange(index, {
                        operator: value as "any of" | "none of",
                      })
                    }
                  />
                </OperatorValueRow.Operator>
                <OperatorValueRow.Value>
                  <MultiSelectInput
                    placeholder="Select"
                    selectedLabel={`${(filter.value as string[]).length} selected`}
                    searchPlaceholder="Values"
                    emptyMessage="No results found."
                    selectAllLabel="Select All"
                    options={Array.from(
                      new Set([
                        ...availableValuesForKey,
                        ...(filter.value as string[]),
                      ]),
                    )
                      .filter((value) => value.length > 0)
                      .map((value) => ({
                        value,
                        label:
                          displayByKeyValue?.[filter.key]?.[value] ?? value,
                      }))}
                    value={filter.value as string[]}
                    onValueChange={(values) =>
                      handleFilterChange(index, { value: values })
                    }
                    disabled={!filter.key}
                  />
                </OperatorValueRow.Value>
              </OperatorValueRow.Root>
            )}
            {mode === "numeric" && (
              <OperatorValueRow.Root>
                <OperatorValueRow.Operator>
                  <SelectInput
                    value={filter.operator}
                    options={NUMERIC_OPERATOR_OPTIONS}
                    placeholder="Operator"
                    aria-label="Operator"
                    dropdownWidth="medium"
                    onValueChange={(value) =>
                      handleFilterChange(index, {
                        operator: value as "=" | ">" | "<" | ">=" | "<=",
                      })
                    }
                  />
                </OperatorValueRow.Operator>
                <OperatorValueRow.Value>
                  <Input
                    type="number"
                    placeholder="Value"
                    value={(filter as NumericKeyValueFilterEntry).value}
                    onChange={(e) =>
                      handleFilterChange(index, {
                        value:
                          e.target.value === ""
                            ? ""
                            : parseFloat(e.target.value),
                      })
                    }
                    disabled={!filter.key}
                  />
                </OperatorValueRow.Value>
              </OperatorValueRow.Root>
            )}
            {mode === "boolean" && (
              <OperatorValueRow.Root>
                <OperatorValueRow.Operator>
                  <SelectInput
                    value={filter.operator}
                    options={BOOLEAN_OPERATOR_OPTIONS}
                    placeholder="Operator"
                    aria-label="Operator"
                    dropdownWidth="medium"
                    onValueChange={(value) =>
                      handleFilterChange(index, {
                        operator: value as "=" | "<>",
                      })
                    }
                  />
                </OperatorValueRow.Operator>
                <OperatorValueRow.Value>
                  <SelectInput
                    value={
                      typeof filter.value === "boolean"
                        ? String(filter.value)
                        : ""
                    }
                    options={BOOLEAN_VALUE_OPTIONS}
                    placeholder="Value"
                    onValueChange={(value) =>
                      handleFilterChange(index, {
                        value: value === "true",
                      })
                    }
                    disabled={!filter.key}
                  />
                </OperatorValueRow.Value>
              </OperatorValueRow.Root>
            )}
            {mode === "string" && (
              <OperatorValueRow.Root>
                <OperatorValueRow.Operator>
                  <SelectInput
                    value={stringRowOperatorValue(
                      filter as StringKeyValueFilterEntry,
                    )}
                    options={stringRowOperatorOptions(numericValues)}
                    placeholder="Operator"
                    aria-label="Operator"
                    dropdownWidth="medium"
                    onValueChange={(value) =>
                      handleFilterChange(index, stringRowOperatorUpdate(value))
                    }
                  />
                </OperatorValueRow.Operator>
                {isStringPresenceOperator(filter.operator) ? null : (
                  <OperatorValueRow.Value>
                    <SuggestingInput
                      value={valueText}
                      error={numericRowError(
                        filter as StringKeyValueFilterEntry,
                        valueText,
                      )}
                      onChange={(value) => {
                        if (isNumericRow) {
                          setTypedNumbers({ ...typedNumbers, [index]: value });
                        }
                        handleFilterChange(index, { value });
                      }}
                      suggestions={
                        filter.key ? (valueOptions?.[filter.key] ?? []) : []
                      }
                      placeholder={isNumericRow ? "Number" : "Value"}
                      disabled={!filter.key}
                    />
                  </OperatorValueRow.Value>
                )}
              </OperatorValueRow.Root>
            )}
          </div>
        );
      })}

      {/* Add another condition within this facet. */}
      <Button
        onClick={handleAddFilter}
        size="sm"
        variant="outline"
        className="w-full"
      >
        <Plus size="base" color="default" __rawClassName="mr-2" />
        Add condition
      </Button>
    </div>
  );
}
