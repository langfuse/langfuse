/* eslint-disable no-nested-ternary */
import type {
  ColumnDefinition,
  FilterState,
  filterOperators,
  SingleValueOption,
} from "@langfuse/shared";
import type { FilterConfig } from "./filter-config";
import { partitionNoneOfEnvironmentValues } from "./managedEnvironmentPolicy";
import { metadataNumberLiteral } from "@/src/features/search-bar/lib/number-literal";

// Pure FilterState transitions behind the sidebar's facet interactions.
// No React: every function maps (context, current state, user input) to the
// next FilterState; useSidebarFilterState wires them to setFilterState and
// analytics. Keeping them here makes each user action a directly
// unit-testable function instead of a branch inside a 2000-line hook.

export type CheckboxOperator = "any of" | "all of" | "none of";
export type TextFilterOperator = "contains" | "does not contain";

export function hasEmptyCheckboxSelection(
  current: FilterState,
  column: string,
) {
  return current.some(
    (filter) =>
      filter.column === column &&
      (filter.type === "stringOptions" || filter.type === "arrayOptions") &&
      filter.operator === "any of" &&
      filter.value.length > 0 &&
      current.some(
        (exclusion) =>
          exclusion.column === column &&
          exclusion.target === filter.target &&
          exclusion.type === filter.type &&
          exclusion.operator === "none of" &&
          filter.value.every((value) => exclusion.value.includes(value)),
      ),
  );
}

/** Options as the sidebar hook receives them (per-column value lists, or
 *  nested key→values records for keyed facets). */
type SidebarFilterOptions = Record<
  string,
  | (string | SingleValueOption)[]
  | Record<string, (string | SingleValueOption)[]>
  | undefined
>;

export type SidebarFilterActionContext = {
  facets: FilterConfig["facets"];
  columnDefinitions: ColumnDefinition[];
  options: SidebarFilterOptions;
  /**
   * The managed environment column, set ONLY while the managed-environment
   * policy is active (hidden environments exist). Drives the explicit
   * enable-all-environments override in applySelection.
   */
  managedEnvironmentColumn?: string;
  /**
   * Hidden environments for the managed-environment policy. Required to
   * distinguish "default plus extra exclusions" (stay in none-of) from
   * "user enabled at least one hidden env" (store as any-of [checked]).
   */
  hiddenEnvironments?: readonly string[];
};

// Represents one active filter row in the key-value facet UI
// Example: key="accuracy", operator="any of", value=["good", "excellent"]
export type KeyValueFilterEntry = {
  target?: string;
  key: string;
  operator: "any of" | "none of";
  value: string[];
};

// Represents one active numeric filter row in the numeric key-value facet UI
// Example: key="accuracy", operator=">=", value=0.8
export type NumericKeyValueFilterEntry = {
  target?: string;
  key: string;
  operator: "=" | ">" | "<" | ">=" | "<=";
  value: number | "";
};

export type BooleanKeyValueFilterEntry = {
  target?: string;
  key: string;
  operator: "=" | "<>";
  value: boolean | "";
};

// Represents one active row in the string key-value facet UI (metadata).
// - A text row (`valueType` absent): key="environment", operator="=",
//   value="production". `is set` / `is not set` are value-less key-presence
//   operators (value stays "").
// - A numeric row (`valueType: "number"`, only on facets with
//   `numericValues`): key="attempt", operator=">", value="2". The value stays
//   the typed text; it becomes a `numberObject` filter once it parses as a
//   finite number.
type StringKeyValueTextEntry = {
  target?: string;
  key: string;
  valueType?: undefined;
  // Every stringObject operator: a filter written outside the facet (URL,
  // search bar) can carry `starts with` / `ends with`.
  operator: (typeof filterOperators.stringObject)[number];
  value: string;
};

export type StringKeyValueFilterEntry =
  | StringKeyValueTextEntry
  | {
      target?: string;
      key: string;
      valueType: "number";
      operator: NumericKeyValueFilterEntry["operator"];
      value: string;
    };

export const isStringKeyValueTextEntry = (
  entry: StringKeyValueFilterEntry,
): entry is StringKeyValueTextEntry => entry.valueType !== "number";

/** `value` as a finite number, or null when it is blank or does not parse. */
const parseNumericEntryValue = (value: string): number | null => {
  // Number("") and Number(" ") are 0, so blank text is checked first.
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * An equality row's value as its number: a plain decimal
 * (`metadataNumberLiteral`: `007` or a 17-digit id would match other text),
 * where one trailing point after an integer is a typing step (`2.` on the
 * way to `2.5`; `2.5.` is no number). Also the exact text a stored number
 * renders as (`1e+21`), so an applied filter from a URL or saved view
 * survives edits to other rows.
 */
const parseNumericEqualityValue = (value: string): number | null => {
  const text = value.trim();
  const integerStep = /^[^.]*\.$/.test(text);
  const literal = metadataNumberLiteral(integerStep ? text.slice(0, -1) : text);
  if (literal !== null) return literal;
  const parsed = parseNumericEntryValue(text);
  return parsed !== null && String(parsed) === text ? parsed : null;
};

/**
 * A numeric key/value row's value as its number, or null while it is not one.
 * Equality takes only a plain decimal (parseNumericEqualityValue);
 * comparisons take any finite number.
 */
export const parseNumericRowValue = (
  operator: NumericKeyValueFilterEntry["operator"],
  value: string,
): number | null =>
  operator === "="
    ? parseNumericEqualityValue(value)
    : parseNumericEntryValue(value);

/**
 * The text a numeric row's input shows: what the user typed while it still
 * parses, under the row's operator, to the applied value (`"2."` for an
 * applied `"2"`, so a decimal can be typed key by key), else the applied
 * value (`.5` typed under `>` shows `0.5` once the row switches to `=`).
 */
export const numericRowText = (
  operator: NumericKeyValueFilterEntry["operator"],
  applied: string,
  typed: string | undefined,
): string =>
  typed !== undefined &&
  parseNumericRowValue(operator, typed) ===
    parseNumericRowValue(operator, applied)
    ? typed
    : applied;

// `is set` / `is not set` filter on key presence, so a row is complete without a
// value — unlike the value operators, whose empty-value rows are still drafts.
export const isStringPresenceOperator = (operator: string): boolean =>
  operator === "is set" || operator === "is not set";

const toValueList = (options: SidebarFilterOptions[string]): string[] | null =>
  Array.isArray(options)
    ? options.map((opt) => (typeof opt === "string" ? opt : opt.value))
    : null;

/**
 * Pure function that determines the operator and values for checkbox-based
 * filter interactions.
 *
 * Checkboxes always show the KEPT set — "no filter" renders every option
 * checked (implicit all). Unchecking from that state therefore expresses an
 * exclusion, and the deselected values persist as `none of [deselected]`
 * (LFE-10717). Materializing the complement (`any of [remaining]`) instead is
 * wrong twice over for multi-valued columns (arrayOptions): a row carrying an
 * excluded value alongside a still-checked one keeps matching (a session with
 * users [X, Y] matches "any of [everyone-but-X]" via Y), and the complement is
 * O(option-count) — at ~1000 user IDs it blows the URL budget (HTTP 431).
 *
 * An EXPLICIT positive selection is never inverted (a trace with tags
 * [tag-1, tag-3] matches "any of [tag-1, tag-2]" but not
 * "none of [tag-3, tag-4, tag-5]"): once an "any of" filter exists, checkbox
 * changes keep it positive, and "all of" is likewise preserved. While a
 * "none of" filter is active, the checked set is the complement of the stored
 * exclusions, so interactions re-derive the exclusions from what is unchecked
 * — carrying over exclusions that fell out of the (top-N-capped, time-scoped)
 * option list, which cannot have been re-checked while invisible.
 *
 * stringOptions (e.g., environment) behave the same way; each row has a
 * single value there, so "none of [deselected]" is exactly equivalent to
 * "any of [selected]".
 *
 * @param params - Filter context including column type, existing filter, selected and available values
 * @returns Object with finalOperator and finalValues to apply
 * @internal
 */
export function resolveCheckboxOperator(params: {
  colType: string | undefined;
  existingFilter: FilterState[number] | undefined;
  values: string[];
  availableValues: string[];
}): { finalOperator: CheckboxOperator; finalValues: string[] } {
  const { colType, existingFilter, values, availableValues } = params;

  if (colType === "arrayOptions") {
    if (
      existingFilter?.operator === "all of" &&
      existingFilter.type === "arrayOptions"
    ) {
      return { finalOperator: "all of", finalValues: values };
    }
    if (
      existingFilter?.operator === "none of" &&
      existingFilter.type === "arrayOptions"
    ) {
      const checked = new Set(values);
      const availableSet = new Set(availableValues);
      const carriedExclusions = existingFilter.value.filter(
        (v) => !availableSet.has(v),
      );
      const deselected = availableValues.filter((v) => !checked.has(v));
      return {
        finalOperator: "none of",
        finalValues: [...carriedExclusions, ...deselected],
      };
    }
    if (!existingFilter) {
      const checked = new Set(values);
      const deselected = availableValues.filter((v) => !checked.has(v));
      return { finalOperator: "none of", finalValues: deselected };
    }
    return { finalOperator: "any of", finalValues: values };
  }

  // For single-valued columns (stringOptions), "none of" inversion is safe
  if (!existingFilter) {
    const deselected = availableValues.filter((v) => !values.includes(v));
    return { finalOperator: "none of", finalValues: deselected };
  }
  if (
    existingFilter.operator === "none of" &&
    existingFilter.type === "stringOptions"
  ) {
    // Same carry-over as the arrayOptions branch above: exclusions outside
    // the current option list are invisible and cannot have been re-checked.
    const checked = new Set(values);
    const availableSet = new Set(availableValues);
    const carriedExclusions = existingFilter.value.filter(
      (v) => !availableSet.has(v),
    );
    const deselected = availableValues.filter((v) => !checked.has(v));
    return {
      finalOperator: "none of",
      finalValues: [...carriedExclusions, ...deselected],
    };
  }
  return { finalOperator: "any of", finalValues: values };
}

/** A single checkbox selection cannot represent conditions for different targets. */
function hasMultipleFilterTargets(
  filters: FilterState,
  column: string,
): boolean {
  return (
    new Set(
      filters
        .filter((filter) => filter.column === column)
        .map((filter) => filter.target),
    ).size > 1
  );
}

/** A categorical sidebar edits one membership predicate, or its text mode. */
export function categoricalFilterEditingReason(
  current: FilterState,
  column: string,
): string | undefined {
  if (hasMultipleFilterTargets(current, column)) {
    return "Edit filters for different targets individually in the filter bar.";
  }
  const conditions = current.filter((filter) => filter.column === column);
  const checkboxConditions = conditions.filter(
    (filter) =>
      filter.type === "stringOptions" || filter.type === "arrayOptions",
  );
  if (conditions.length === 0) return undefined;
  if (conditions.length === 1 && checkboxConditions.length === 1)
    return undefined;
  if (
    conditions.every(
      (filter) =>
        filter.type === "string" &&
        (filter.operator === "contains" ||
          filter.operator === "does not contain"),
    )
  )
    return undefined;

  // The legacy empty selection is an any-of and none-of of the same set.
  // Its checkbox reset clears both halves as one selection.
  const [first, second] = checkboxConditions;
  if (
    conditions.length === 2 &&
    first &&
    second &&
    hasEmptyCheckboxSelection(conditions, column) &&
    first.value.every((value) => second.value.includes(value)) &&
    second.value.every((value) => first.value.includes(value))
  )
    return undefined;

  return "Edit these conditions in the filter bar.";
}

/**
 * Applies a checkbox/boolean facet selection to the state. Returns `current`
 * unchanged when the column is unknown or its options are not enumerable.
 * @internal
 */
export function applySelection(
  ctx: SidebarFilterActionContext,
  current: FilterState,
  column: string,
  values: string[],
  operator?: CheckboxOperator,
): FilterState {
  if (hasMultipleFilterTargets(current, column)) return current;
  // Changing operators without selecting values must not turn an empty
  // selection into a vacuous all-of/none-of that matches everything.
  if (
    operator !== undefined &&
    values.length === 0 &&
    hasEmptyCheckboxSelection(current, column)
  ) {
    return current;
  }
  const existingFilter = current.find((f) => f.column === column);
  const target = existingFilter?.target
    ? { target: existingFilter.target }
    : {};
  const other = current.filter((f) => f.column !== column);

  const facet = ctx.facets.find((f) => f.column === column);
  if (!facet) return current;
  if (
    facet.type === "categorical" &&
    categoricalFilterEditingReason(current, column)
  )
    return current;

  const colDef = ctx.columnDefinitions.find(
    (c) => c.id === column || c.name === column,
  );
  const colType = colDef?.type;

  // Handle boolean facets
  if (facet.type === "boolean") {
    const trueLabel = facet.trueLabel ?? "True";
    const falseLabel = facet.falseLabel ?? "False";
    const invert = facet.invertValue ?? false;

    if (values.length === 0 || values.length === 2) return other;
    if (values.includes(trueLabel)) {
      return [
        ...other,
        {
          column,
          ...target,
          type: "boolean" as const,
          operator: "=" as const,
          value: !invert,
        },
      ];
    }
    if (values.includes(falseLabel)) {
      return [
        ...other,
        {
          column,
          ...target,
          type: "boolean" as const,
          operator: "=" as const,
          value: !!invert,
        },
      ];
    }
    return other;
  }

  // Handle numeric facets
  if (facet.type === "numeric") {
    return other;
  }

  // Handle categorical facets
  if (!(column in ctx.options)) return current;
  const availableValues = toValueList(ctx.options[column]);

  // For nested structures (keyValue filters), skip this logic
  if (availableValues === null) {
    return current;
  }

  const filterType: "arrayOptions" | "stringOptions" =
    colType === "arrayOptions" ? "arrayOptions" : "stringOptions";

  if (operator === undefined && values.length === 0) {
    // Unchecking the last value of a positive selection (Only, or any-of /
    // all-of) returns to the implicit-all default. Turning that empty
    // selection into `none of` every loaded value is a different gesture:
    // it is what unchecking from the all-checked default, or from an active
    // exclusion, means. Unlisted values may still match those exclusions;
    // this is not match-nothing.
    const positiveSelection =
      (existingFilter?.type === "stringOptions" ||
        existingFilter?.type === "arrayOptions") &&
      (existingFilter.operator === "any of" ||
        existingFilter.operator === "all of");
    if (positiveSelection) {
      // An exact legacy empty pair is also one selection; both halves reset.
      return other;
    }

    const previousValues =
      existingFilter?.type === "stringOptions" ||
      existingFilter?.type === "arrayOptions"
        ? existingFilter.value
        : [];
    const excludedValues = [
      ...new Set([...availableValues, ...previousValues]),
    ];
    if (excludedValues.length === 0) return other;
    return [
      ...other,
      {
        column,
        ...target,
        type: filterType,
        operator: "none of",
        value: excludedValues,
      },
    ];
  }

  // Determine operator and values based on context
  let finalOperator: CheckboxOperator;
  let finalValues: string[];
  const isManagedEnvironmentColumn = column === ctx.managedEnvironmentColumn;
  // For an active "none of" filter, "all checked" is not the same as
  // "no filter": exclusions outside the current option list may still be
  // live. Skip the all-selected removal shortcut and let
  // resolveCheckboxOperator re-derive the exclusion set (an emptied set is
  // removed below). The managed
  // environment column is exempt: its all-selected shortcut persists the
  // explicit enable-all-environments override, and its hidden
  // environments are always listed, so there is nothing to carry.
  const preserveNoneOfOperator =
    (colType === "arrayOptions" &&
      existingFilter?.type === "arrayOptions" &&
      existingFilter.operator === "none of") ||
    (colType !== "arrayOptions" &&
      existingFilter?.type === "stringOptions" &&
      existingFilter.operator === "none of" &&
      !isManagedEnvironmentColumn);
  const preservePositiveOperator =
    (existingFilter?.type === "stringOptions" ||
      existingFilter?.type === "arrayOptions") &&
    (existingFilter.operator === "any of" ||
      existingFilter.operator === "all of");

  if (operator !== undefined) {
    // Explicit operator provided (e.g., from "Only" button or operator toggle) - use as-is
    finalOperator = operator;
    finalValues = values;

    // An empty "none of" excludes nothing: since deselecting from the
    // all-checked default now enters NONE mode by itself, toggling NONE
    // without a selection is a no-op rather than a persisted vacuous
    // filter (which would light the badge while matching everything).
    if (finalOperator === "none of" && finalValues.length === 0) {
      return other;
    }
  } else {
    // All loaded options need not be every value in this column. An explicit
    // positive membership set stays finite when all loaded options are checked.
    if (
      !preserveNoneOfOperator &&
      !preservePositiveOperator &&
      values.length > 0 &&
      values.length === availableValues.length &&
      availableValues.every((v) => values.includes(v))
    ) {
      // Keep explicit override when user intentionally enables all environments.
      if (isManagedEnvironmentColumn && values.length > 0) {
        return [
          ...other,
          {
            column,
            ...target,
            type: "stringOptions" as const,
            operator: "any of" as const,
            value: values,
          },
        ];
      }
      return other;
    }
    // Checkbox interaction - smart operator selection
    ({ finalOperator, finalValues } = resolveCheckboxOperator({
      colType,
      existingFilter,
      values,
      availableValues,
    }));

    // Re-checking the last excluded value empties the exclusion set:
    // return to the implicit-all default instead of persisting an empty
    // "none of" filter.
    if (finalOperator === "none of" && finalValues.length === 0) {
      return other;
    }
  }

  // Managed environment: a none-of that does not exclude every hidden env
  // means the user enabled at least one hidden environment. Store that as
  // a positive any-of of the checked set so it cannot be confused with
  // "default plus extra exclusions" (`none of [hidden ∪ extras]`). Shared
  // by checkbox writes and the explicit-operator path (Only / operator
  // toggle) so the sidebar never persists extras-only none-of.
  const hiddenEnvironments = ctx.hiddenEnvironments ?? [];
  if (
    isManagedEnvironmentColumn &&
    finalOperator === "none of" &&
    hiddenEnvironments.length > 0
  ) {
    const { excludesAllHidden } = partitionNoneOfEnvironmentValues({
      values: finalValues,
      hiddenEnvironments,
    });
    if (!excludesAllHidden) {
      finalOperator = "any of";
      finalValues = values;
    }
  }

  if (filterType === "arrayOptions") {
    return [
      ...other,
      {
        column,
        ...target,
        type: "arrayOptions" as const,
        operator: finalOperator,
        value: finalValues,
      },
    ];
  }

  // stringOptions only supports "any of" | "none of", not "all of".
  // finalOperator can be "all of" because the caller's signature allows it,
  // but this shouldn't happen: the UI only shows the operator toggle for
  // arrayOptions. We just prevent a TS build error here.
  const stringOperator: "any of" | "none of" =
    finalOperator === "all of" ? "any of" : finalOperator;

  return [
    ...other,
    {
      column,
      ...target,
      type: "stringOptions" as const,
      operator: stringOperator,
      value: finalValues,
    },
  ];
}

/**
 * A checkbox interaction: text filters on the column are dropped first
 * (mutually exclusive with checkbox selections), then the selection applies.
 */
export function applyCheckboxSelection(
  ctx: SidebarFilterActionContext,
  current: FilterState,
  column: string,
  values: string[],
  operator?: CheckboxOperator,
): FilterState {
  if (hasMultipleFilterTargets(current, column)) return current;
  if (
    ctx.facets.some(
      (facet) => facet.column === column && facet.type === "categorical",
    ) &&
    categoricalFilterEditingReason(current, column)
  )
    return current;
  const withoutTextFilters = current.filter(
    (f) =>
      !(
        f.column === column &&
        f.type === "string" &&
        (f.operator === "contains" || f.operator === "does not contain")
      ),
  );
  const next = applySelection(
    ctx,
    withoutTextFilters,
    column,
    values,
    operator,
  );
  const target = current.find((filter) => filter.column === column)?.target;
  return target
    ? next.map((filter) =>
        filter.column === column ? { ...filter, target } : filter,
      )
    : next;
}

/**
 * Derives the selection an "Only <value>" click should apply, or null when
 * the column cannot take one (unknown facet, non-enumerable options).
 *
 * "Only" is a positive selection: an active "none of" exclusion is replaced
 * rather than preserved — `none of [value]` would mean everything-EXCEPT-
 * value, the opposite of "only". "all of" is kept (all of one value = has
 * that value).
 */
export function buildOnlySelection(
  ctx: SidebarFilterActionContext,
  current: FilterState,
  column: string,
  value: string,
): { values: string[]; operator?: CheckboxOperator } | null {
  const facet = ctx.facets.find((f) => f.column === column);
  if (!facet) return null;
  if (
    facet.type === "categorical" &&
    categoricalFilterEditingReason(current, column)
  )
    return null;

  // Boolean facets take the plain single-value path (no operator).
  if (facet.type === "boolean") {
    return { values: [value] };
  }

  if (!(column in ctx.options)) return null;
  // Only applies for array-type options (not nested objects)
  if (toValueList(ctx.options[column]) === null) return null;

  const columnType = ctx.columnDefinitions.find(
    (columnDefinition) => columnDefinition.id === column,
  )?.type;
  const existingFilter = current.find((f) => f.column === column);
  const operator: CheckboxOperator =
    columnType === "arrayOptions" &&
    existingFilter?.type === "arrayOptions" &&
    (existingFilter.operator === "any of" ||
      existingFilter.operator === "all of")
      ? existingFilter.operator
      : "any of";
  return { values: [value], operator };
}

/**
 * Derives the values an operator toggle (Any of / All of / None of) should
 * re-apply under the new operator, plus the previous operator for analytics.
 * Returns null when the column's existing filter cannot take an operator
 * change (non-checkbox filter types).
 */
export function deriveOperatorChange(
  ctx: SidebarFilterActionContext,
  current: FilterState,
  column: string,
): { values: string[]; fromOperator?: string } | null {
  if (categoricalFilterEditingReason(current, column)) return null;
  const existingFilter = current.find((f) => f.column === column);
  if (!existingFilter) {
    // Without selected values there is no valid persisted filter yet.
    return { values: [], fromOperator: undefined };
  }

  // Only works for arrayOptions and stringOptions filters
  if (
    existingFilter.type !== "arrayOptions" &&
    existingFilter.type !== "stringOptions"
  ) {
    return null;
  }

  if (hasEmptyCheckboxSelection(current, column)) {
    return { values: [], fromOperator: existingFilter.operator };
  }

  // For "none of", the SELECTED values are the complement of the stored
  // exclusions (arrayOptions stores the exclusions directly).
  const availableValues = toValueList(ctx.options[column]) ?? [];
  const currentValues =
    existingFilter.operator === "none of"
      ? existingFilter.type === "arrayOptions"
        ? existingFilter.value
        : availableValues.filter((v) => !new Set(existingFilter.value).has(v))
      : existingFilter.value;

  return { values: currentValues, fromOperator: existingFilter.operator };
}

/**
 * Applies a numeric range facet. `null` clears the column; a range always
 * persists both bounds (even at min/max) so the facet reads as active.
 */
export function applyNumericRange(
  current: FilterState,
  column: string,
  value: [number, number] | null,
): FilterState {
  const withoutNumeric = current.filter((f) => f.column !== column);
  if (value === null) return withoutNumeric;

  return [
    ...withoutNumeric,
    {
      column,
      type: "number" as const,
      operator: ">=" as const,
      value: value[0],
    },
    {
      column,
      type: "number" as const,
      operator: "<=" as const,
      value: value[1],
    },
  ];
}

/** Applies a plain string facet as a `contains` filter; blank clears it. */
export function applyStringContains(
  current: FilterState,
  column: string,
  value: string,
): FilterState {
  const withoutString = current.filter((f) => f.column !== column);
  if (value.trim() === "") return withoutString;
  return [
    ...withoutString,
    {
      column,
      type: "string" as const,
      operator: "contains" as const,
      value,
    },
  ];
}

/**
 * Adds a contains/does-not-contain text filter, dropping the column's
 * checkbox filters (mutually exclusive). Returns null for blank input
 * (caller no-ops).
 */
export function addTextFilterEntry(
  current: FilterState,
  column: string,
  operator: TextFilterOperator,
  value: string,
): FilterState | null {
  if (!value.trim() || categoricalFilterEditingReason(current, column))
    return null;
  const target = current.find((filter) => filter.column === column)?.target;

  const withoutCheckboxFilters = current.filter(
    (f) =>
      !(
        f.column === column &&
        (f.type === "stringOptions" || f.type === "arrayOptions")
      ),
  );

  return [
    ...withoutCheckboxFilters,
    {
      column,
      ...(target ? { target } : {}),
      type: "string",
      operator,
      value: value.trim(),
    },
  ];
}

/** Removes one text filter identified by operator + value. */
export function removeTextFilterEntry(
  current: FilterState,
  column: string,
  operator: TextFilterOperator,
  value: string,
): FilterState {
  if (categoricalFilterEditingReason(current, column)) return current;
  return current.filter(
    (f) =>
      !(
        f.column === column &&
        f.type === "string" &&
        f.operator === operator &&
        f.value === value
      ),
  );
}

export type KeyedFilterKind =
  | "categoryOptions"
  | "numberObject"
  | "booleanObject"
  | "stringObject";

/** Removes every filter of the given types on the column (keyed facet reset). */
export function removeColumnFiltersOfType(
  current: FilterState,
  column: string,
  type: KeyedFilterKind | readonly KeyedFilterKind[],
): FilterState {
  const types: readonly string[] = typeof type === "string" ? [type] : type;
  return current.filter(
    (f) => !(f.column === column && types.includes(f.type)),
  );
}

/**
 * Replaces a keyed facet's rows (metadata, categorical/numeric/boolean
 * scores): drops the column's existing filters of that kind and appends the
 * COMPLETE rows — entries still missing a key or value are UI drafts and are
 * filtered out here, not persisted. A `stringObject` update with
 * `numericValues` owns the column's `numberObject` filters too: its numeric
 * rows replace them, and a numeric row whose value does not parse is a draft.
 * Without `numericValues` the entries are text rows only.
 */
export function applyKeyedFilterEntries(
  current: FilterState,
  column: string,
  update:
    | { kind: "categoryOptions"; entries: KeyValueFilterEntry[] }
    | { kind: "numberObject"; entries: NumericKeyValueFilterEntry[] }
    | { kind: "booleanObject"; entries: BooleanKeyValueFilterEntry[] }
    | {
        kind: "stringObject";
        numericValues?: false;
        entries: StringKeyValueTextEntry[];
      }
    | {
        kind: "stringObject";
        numericValues: true;
        entries: StringKeyValueFilterEntry[];
      },
): FilterState {
  const without = removeColumnFiltersOfType(
    current,
    column,
    update.kind === "stringObject" && update.numericValues
      ? ["stringObject", "numberObject"]
      : update.kind,
  );

  switch (update.kind) {
    case "categoryOptions":
      return [
        ...without,
        ...update.entries
          .filter((entry) => entry.key && entry.value.length > 0)
          .map((entry) => ({
            column,
            type: "categoryOptions" as const,
            operator: entry.operator,
            key: entry.key,
            ...(entry.target ? { target: entry.target } : {}),
            value: entry.value,
          })),
      ];
    case "numberObject":
      return [
        ...without,
        ...update.entries
          .filter((entry) => entry.key && entry.value !== "")
          .map((entry) => ({
            column,
            type: "numberObject" as const,
            operator: entry.operator,
            key: entry.key,
            ...(entry.target ? { target: entry.target } : {}),
            value: entry.value as number,
          })),
      ];
    case "booleanObject":
      return [
        ...without,
        ...update.entries
          .filter((entry) => entry.key && entry.value !== "")
          .map((entry) => ({
            column,
            type: "booleanObject" as const,
            operator: entry.operator,
            key: entry.key,
            ...(entry.target ? { target: entry.target } : {}),
            value: entry.value as boolean,
          })),
      ];
    case "stringObject":
      return [
        ...without,
        ...update.entries.flatMap((entry: StringKeyValueFilterEntry) =>
          stringFacetRowToFilters(column, entry),
        ),
      ];
  }
}

/**
 * One string facet row as its filter: `[]` for a draft (no key, no value, or
 * a numeric value that does not parse), a `numberObject` filter for a numeric
 * row, a `stringObject` filter otherwise.
 */
function stringFacetRowToFilters(
  column: string,
  entry: StringKeyValueFilterEntry,
): FilterState {
  if (!entry.key) return [];
  const target = entry.target ? { target: entry.target } : {};
  if (entry.valueType === "number") {
    const value = parseNumericRowValue(entry.operator, entry.value);
    if (value === null) return [];
    return [
      {
        column,
        type: "numberObject",
        operator: entry.operator,
        key: entry.key,
        ...target,
        value,
      },
    ];
  }
  const isPresence = isStringPresenceOperator(entry.operator);
  if (!isPresence && entry.value.trim() === "") return [];
  return [
    {
      column,
      type: "stringObject",
      operator: entry.operator,
      key: entry.key,
      ...target,
      // Presence operators carry no value.
      value: isPresence ? "" : entry.value,
    },
  ];
}

/**
 * The inverse of `stringFacetRowToFilters`: the column's `stringObject`
 * filters, plus its `numberObject` filters on a `numericValues` facet, as
 * rows in filter-state order.
 */
export function stringFacetRowsOf(
  current: FilterState,
  column: string,
  numericValues: boolean,
): StringKeyValueFilterEntry[] {
  return current.flatMap((f): StringKeyValueFilterEntry[] => {
    if (f.column !== column) return [];
    const target = f.target ? { target: f.target } : {};
    if (f.type === "stringObject") {
      return [{ key: f.key, ...target, operator: f.operator, value: f.value }];
    }
    if (numericValues && f.type === "numberObject") {
      return [
        {
          key: f.key,
          ...target,
          valueType: "number",
          operator: f.operator,
          value: String(f.value),
        },
      ];
    }
    return [];
  });
}

/**
 * Categorical facet reset: clears the column's checkbox filters AND its
 * text (contains / does not contain) filters in one step.
 */
export function clearCategoricalColumn(
  current: FilterState,
  column: string,
): FilterState {
  return current.filter(
    (f) =>
      !(
        f.column === column &&
        (f.type === "stringOptions" ||
          f.type === "arrayOptions" ||
          (f.type === "string" &&
            (f.operator === "contains" || f.operator === "does not contain")))
      ),
  );
}
