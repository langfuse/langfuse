import { Fragment, useState } from "react";
import { Plus, X } from "@langfuse/icons";
import {
  filterOperators,
  normalizeLegacySessionPositionInTraceKey,
  singleFilter,
  type ColumnDefinition,
  type FilterState,
} from "@langfuse/shared";
import { Input } from "../Input/Input";
import { Banner } from "../Banner/Banner";
import { defaultFilter } from "cmdk";
import { ControlledSelectInput } from "../ControlledSelectInput/ControlledSelectInput";
import { ControlledMultiSelectInput } from "../ControlledMultiSelectInput/ControlledMultiSelectInput";

type Option = { value: string; label: string; secondaryLabel?: string };

function matchingOptions(options: Option[], search: string) {
  const query = search.trim();
  if (query === "") return options;
  return options
    .map((option) => ({
      option,
      rank: defaultFilter!(option.value.trim(), query, [option.label.trim()]),
    }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .map(({ option }) => option);
}

function searchableOptions(
  options: Option[],
  value: string,
  search: string,
  customOption?: Option,
) {
  const results = [...matchingOptions(options, search)];
  if (
    customOption &&
    !options.some((option) => option.value === customOption.value)
  )
    results.push(customOption);
  return {
    options: results,
    value:
      options.find((option) => option.value === value) ??
      (value === "" ? null : { value, label: value }),
  };
}

function fixedOptions(options: Option[], value: string) {
  return {
    options,
    value: options.find((option) => option.value === value) ?? null,
  };
}

type FilterDraft = Partial<
  Pick<FilterState[number], "column" | "operator" | "type" | "value" | "target">
> & { key?: string };

type OpenPicker = {
  status: "open";
  rowIndex: number;
  search: string;
};

export type FilterPickerState =
  | { status: "closed" }
  | (OpenPicker & { field: "column" | "key" | "position" | "operator" })
  | (OpenPicker & { field: "value"; columnId: string });

export type FilterBuilderColumn = ColumnDefinition & {
  /** Enables key and value suggestions for stringObject columns. */
  valueSuggestionsByKey?: Readonly<
    Record<string, readonly { value: string; displayValue?: string }[]>
  >;
  hiddenUnlessSelected?: boolean;
  optionsLoading?: boolean;
  notice?: { severity: "info" | "warning" | "error"; message: string };
  /** Allow entering values beyond the suggestions for option columns. */
  allowCustomValues?: boolean;
};

type FilterBuilderAnalyticsEvent =
  | {
      type: "applied";
      column: string;
      filterType: FilterState[number]["type"];
      operator: FilterState[number]["operator"];
      valueCount: number;
      conditionCount: number;
      columnConditionCount: number;
    }
  | { type: "cleared"; clearedCount: number };

export function ControlledFilterBuilderEditor({
  draft,
  onDraftChange,
  pickerState,
  onPickerStateChange,
  columns,
  operators: operatorOverrides,
  disabled,
  onAnalyticsEvent,
}: {
  draft: readonly FilterDraft[];
  onDraftChange: (
    draft: FilterDraft[],
    result: { validFilters: FilterState },
  ) => void;
  columns: readonly FilterBuilderColumn[];
  operators?: Partial<Record<keyof typeof filterOperators, readonly string[]>>;
  disabled?: boolean;
  onAnalyticsEvent?: (event: FilterBuilderAnalyticsEvent) => void;
} & (
  | {
      pickerState: FilterPickerState;
      onPickerStateChange: (state: FilterPickerState) => void;
    }
  | { pickerState?: never; onPickerStateChange?: never }
)) {
  const [internalPickerState, setInternalPickerState] =
    useState<FilterPickerState>({ status: "closed" });
  const state = pickerState ?? internalPickerState;
  const setPickerState = onPickerStateChange ?? setInternalPickerState;
  const picker = state.status === "open" ? state : null;
  const findColumn = (identifier: string | undefined) =>
    columns.find((column) => column.name === identifier) ??
    columns.find(
      (column) =>
        identifier !== undefined &&
        (column.id === identifier || column.aliases?.includes(identifier)),
    );

  const getOperators = (type: keyof typeof filterOperators) =>
    filterOperators[type].filter(
      (operator) => operatorOverrides?.[type]?.includes(operator) ?? true,
    );

  const parseFilter = (filter: FilterDraft) => {
    const parsed = singleFilter.safeParse(filter);
    if (!parsed.success) return undefined;
    const column = findColumn(parsed.data.column);
    if (column?.type !== parsed.data.type) return undefined;
    return parsed.data;
  };

  const updateDraft = (
    next: FilterDraft[],
    action:
      | { type: "edit"; index: number }
      | { type: "remove" }
      | { type: "add" },
  ) => {
    const parsed = next.map(parseFilter);
    const validFilters = parsed.filter((filter) => filter !== undefined);
    if (onAnalyticsEvent && action.type === "edit") {
      const applied = parsed[action.index];
      if (applied && !parseFilter(draft[action.index])) {
        onAnalyticsEvent({
          type: "applied",
          column: applied.column,
          filterType: applied.type,
          operator: applied.operator,
          valueCount: Array.isArray(applied.value) ? applied.value.length : 1,
          conditionCount: validFilters.length,
          columnConditionCount: validFilters.filter(
            (filter) => filter.column === applied.column,
          ).length,
        });
      }
    }
    if (onAnalyticsEvent && action.type === "remove") {
      const previousCount = draft.map(parseFilter).filter(Boolean).length;
      const clearedCount = previousCount - validFilters.length;
      if (clearedCount > 0) onAnalyticsEvent({ type: "cleared", clearedCount });
    }
    onDraftChange(next, { validFilters });
  };

  return (
    <fieldset disabled={disabled} className="ph-no-capture grid min-w-0 gap-2">
      {draft.map((filter, index) => {
        const column = findColumn(filter.column);
        const pickerState = (field: NonNullable<typeof picker>["field"]) => {
          const active =
            picker?.rowIndex === index && picker.field === field
              ? picker
              : null;
          return {
            openState: {
              open: active !== null,
              onOpenChange: (open: boolean) => {
                if (open && !active) {
                  const next = {
                    status: "open" as const,
                    rowIndex: index,
                    search: "",
                  };
                  if (field === "value") {
                    if (column)
                      setPickerState({ ...next, field, columnId: column.id });
                  } else {
                    setPickerState({ ...next, field });
                  }
                } else if (!open && active) {
                  setPickerState({ status: "closed" });
                }
              },
            },
            searchState: {
              value: active?.search ?? "",
              onValueChange: (search: string) => {
                if (active && search !== active.search) {
                  setPickerState({ ...active, search });
                }
              },
            },
          };
        };
        const columnPicker = pickerState("column");
        const operators = column ? getOperators(column.type) : [];
        const position = normalizeLegacySessionPositionInTraceKey(filter.key);
        const needsOrdinal =
          position === "nthFromStart" || position === "nthFromEnd";
        const numberColumn = column?.type === "number" ? column : undefined;
        const date =
          filter.type === "datetime" && filter.value instanceof Date
            ? filter.value
            : undefined;
        const objectColumn =
          column?.type === "numberObject" ||
          column?.type === "booleanObject" ||
          column?.type === "stringObject"
            ? column
            : undefined;
        const notice = column?.notice;
        const keyLabel = column?.type === "stringObject" ? "Key" : "Score";
        const keyOptions = objectColumn?.keyOptions?.filter(Boolean) ?? [];
        const suggestedValues =
          column?.type === "stringObject"
            ? column.valueSuggestionsByKey
            : undefined;
        const suggestStringObject = suggestedValues !== undefined;
        const metadataKey = filter.key ?? "";
        const valueSuggestions =
          suggestedValues && Object.hasOwn(suggestedValues, metadataKey)
            ? suggestedValues[metadataKey]
            : [];
        const customOption = ({ query }: { query: string }) =>
          query
            ? { value: query, label: query, secondaryLabel: "Use custom value" }
            : undefined;
        const categoryColumn =
          column?.type === "categoryOptions" ? column : undefined;
        let valueOptions;
        if (categoryColumn) {
          valueOptions = (
            categoryColumn.options.find(({ label }) => label === filter.key)
              ?.values ?? []
          ).map((value) => ({ value, label: value }));
        } else if (
          column?.type === "arrayOptions" ||
          column?.type === "stringOptions"
        ) {
          valueOptions = column.options.map(({ value, displayValue }) => ({
            value,
            label: displayValue ?? value,
          }));
        }
        const valueSearch = pickerState("value").searchState.value.trim();
        const selectedValues = Array.isArray(filter.value) ? filter.value : [];
        const allowsCustomValues =
          (column?.type === "stringOptions" ||
            column?.type === "arrayOptions") &&
          column.allowCustomValues;
        const multiOptions = valueOptions ?? [];
        const availableOptions = allowsCustomValues
          ? [
              ...multiOptions,
              ...selectedValues
                .filter(
                  (value) =>
                    !multiOptions.some((option) => option.value === value),
                )
                .map((value) => ({ value, label: value })),
            ]
          : multiOptions;
        const additionalValue =
          allowsCustomValues &&
          valueSearch !== "" &&
          !availableOptions.some((option) => option.value === valueSearch)
            ? {
                value: valueSearch,
                label: valueSearch,
                secondaryLabel: "Add value",
              }
            : undefined;
        const updateRow = (next: FilterDraft) =>
          updateDraft(
            draft.map((row, rowIndex) => (rowIndex === index ? next : row)),
            { type: "edit", index },
          );

        return (
          <Fragment key={index}>
            <div className="flex flex-wrap items-center gap-2 [&>*:not(:last-child)]:w-auto [&>*:not(:last-child)]:min-w-0 [&>*:not(:last-child)]:flex-[1_1_7rem]">
              <ControlledSelectInput
                aria-label="Column"
                placeholder="Column"
                {...searchableOptions(
                  columns
                    .filter(
                      ({ name, hiddenUnlessSelected }) =>
                        column?.name === name || !hiddenUnlessSelected,
                    )
                    .map(({ name }) => ({ value: name, label: name })),
                  column?.name ?? "",
                  columnPicker.searchState.value,
                )}
                openState={columnPicker.openState}
                search={{
                  placeholder: "Search columns",
                  ...columnPicker.searchState,
                }}
                noCapture
                onValueChange={({ value: name }) => {
                  const selected = columns.find(
                    (column) => column.name === name,
                  );
                  if (!selected) return;
                  const operator = getOperators(selected.type)[0];
                  if (!operator) return;
                  let value: FilterDraft["value"];
                  if (
                    selected.type === "null" ||
                    operator === "is not empty" ||
                    operator === "is set" ||
                    operator === "is not set"
                  ) {
                    value = "";
                  } else if (
                    selected.type === "booleanObject" ||
                    selected.type === "boolean"
                  ) {
                    value = true;
                  }
                  updateRow({
                    column: name,
                    type: selected.type,
                    operator,
                    key:
                      selected.type === "positionInTrace" ? "last" : undefined,
                    value,
                  });
                }}
              />
              {suggestStringObject && (
                <ControlledSelectInput
                  aria-label="Key"
                  placeholder="Key"
                  {...searchableOptions(
                    keyOptions.map((key) => ({
                      value: key,
                      label: key,
                    })),
                    filter.key ?? "",
                    pickerState("key").searchState.value,
                    customOption({
                      query: pickerState("key").searchState.value.trim(),
                    }),
                  )}
                  openState={pickerState("key").openState}
                  search={{
                    placeholder: "Search keys",
                    ...pickerState("key").searchState,
                  }}

                  noCapture
                  onValueChange={({ value: key }) =>
                    updateRow({ ...filter, key })
                  }
                />
              )}
              {!suggestStringObject &&
                (categoryColumn || keyOptions.length > 0) && (
                  <ControlledSelectInput
                    search={false}
                    aria-label={keyLabel}
                    openState={pickerState("key").openState}
                    placeholder={keyLabel}
                    {...fixedOptions(
                      (categoryColumn
                        ? categoryColumn.options.map(({ label }) => label)
                        : keyOptions
                      ).map((key) => ({ value: key, label: key })),
                      filter.key ?? "",
                    )}
                    noCapture
                    onValueChange={({ value: key }) =>
                      updateRow({
                        ...filter,
                        key,
                        value: categoryColumn ? undefined : filter.value,
                      })
                    }
                  />
                )}
              {!suggestStringObject &&
                objectColumn &&
                keyOptions.length === 0 && (
                  <Input
                    aria-label={keyLabel}
                    placeholder={keyLabel}
                    value={filter.key ?? ""}
                    noCapture
                    onChange={(event) =>
                      updateRow({ ...filter, key: event.target.value })
                    }
                  />
                )}
              {filter.type === "positionInTrace" && (
                <ControlledSelectInput
                  search={false}
                  aria-label="Position"
                  openState={pickerState("position").openState}
                  placeholder="Position"
                  {...fixedOptions(
                    [
                      { value: "first", label: "First" },
                      { value: "last", label: "Last" },
                      { value: "nthFromStart", label: "Nth from start" },
                      { value: "nthFromEnd", label: "Nth from end" },
                    ],
                    position ?? "last",
                  )}
                  onValueChange={({ value: key }) => {
                    const ordinal =
                      typeof filter.value === "number" ? filter.value : 1;
                    const needsOrdinal =
                      key === "nthFromStart" || key === "nthFromEnd";
                    updateRow({
                      ...filter,
                      key,
                      value: needsOrdinal ? ordinal : undefined,
                    });
                  }}
                />
              )}
              <ControlledSelectInput
                search={false}
                aria-label="Operator"
                openState={pickerState("operator").openState}
                placeholder="Operator"
                {...fixedOptions(
                  operators.map((operator) => ({
                    value: operator,
                    label: operator,
                  })),
                  filter.operator ?? "",
                )}
                disabled={!column}
                onValueChange={({ value: operator }) => {
                  const selected = operators.find(
                    (option) => option === operator,
                  );
                  if (!column || !selected) return;
                  const needsNoValue =
                    operator === "is not empty" ||
                    operator === "is set" ||
                    operator === "is not set";
                  updateRow({
                    ...filter,
                    operator: selected,
                    value: needsNoValue ? "" : filter.value,
                  });
                }}
              />
              {(filter.type === "string" || filter.type === "stringObject") &&
                filter.operator !== "is not empty" &&
                filter.operator !== "is set" &&
                filter.operator !== "is not set" &&
                (suggestStringObject ? (
                  <ControlledSelectInput
                    aria-label="Value"
                    placeholder="Value"
                    {...searchableOptions(
                      valueSuggestions.map(({ value, displayValue }) => ({
                        value,
                        label: displayValue ?? value,
                      })),
                      typeof filter.value === "string" ? filter.value : "",
                      pickerState("value").searchState.value,
                      customOption({
                        query: pickerState("value").searchState.value.trim(),
                      }),
                    )}
                    openState={pickerState("value").openState}
                    search={{
                      placeholder: "Search values",
                      ...pickerState("value").searchState,
                    }}

                    noCapture
                    onValueChange={({ value: value }) =>
                      updateRow({ ...filter, value })
                    }
                  />
                ) : (
                  <Input
                    aria-label="Value"
                    placeholder="Value"
                    value={typeof filter.value === "string" ? filter.value : ""}
                    noCapture
                    onChange={(event) =>
                      updateRow({ ...filter, value: event.target.value })
                    }
                  />
                ))}
              {(filter.type === "number" ||
                filter.type === "numberObject" ||
                (filter.type === "positionInTrace" && needsOrdinal)) && (
                <Input
                  aria-label="Value"
                  placeholder="Value"
                  type="number"
                  min={
                    filter.type === "positionInTrace" ? 1 : numberColumn?.min
                  }
                  step={
                    filter.type === "positionInTrace"
                      ? 1
                      : (numberColumn?.step ?? "any")
                  }
                  value={typeof filter.value === "number" ? filter.value : ""}
                  noCapture
                  onChange={(event) => {
                    const value = event.target.valueAsNumber;
                    const valid =
                      filter.type === "positionInTrace"
                        ? Number.isInteger(value) && value >= 1
                        : Number.isFinite(value);
                    updateRow({
                      ...filter,
                      value: valid ? value : undefined,
                    });
                  }}
                />
              )}
              {filter.type === "datetime" && (
                <Input
                  aria-label="Date and time"
                  type="datetime-local"
                  step={1}
                  noCapture
                  value={
                    date && Number.isFinite(date.getTime())
                      ? new Date(
                          date.getTime() - date.getTimezoneOffset() * 60_000,
                        )
                          .toISOString()
                          .slice(0, 19)
                      : ""
                  }
                  onChange={(event) => {
                    const input = event.target.value;
                    updateRow({
                      ...filter,
                      value: input ? new Date(input) : undefined,
                    });
                  }}
                />
              )}
              {(filter.type === "booleanObject" ||
                filter.type === "boolean") && (
                <ControlledSelectInput
                  search={false}
                  aria-label="Value"
                  placeholder="Value"
                  openState={pickerState("value").openState}
                  {...fixedOptions(
                    [
                      { value: "true", label: "true" },
                      { value: "false", label: "false" },
                    ],
                    typeof filter.value === "boolean"
                      ? String(filter.value)
                      : "",
                  )}
                  noCapture
                  onValueChange={({ value: value }) =>
                    updateRow({ ...filter, value: value === "true" })
                  }
                />
              )}
              {valueOptions && (
                <ControlledMultiSelectInput
                  {...pickerState("value")}
                  aria-label="Values"
                  placeholder="Value"
                  searchPlaceholder="Search values"
                  emptyMessage={
                    column?.optionsLoading
                      ? "Loading values…"
                      : "No values found."
                  }
                  options={matchingOptions(availableOptions, valueSearch)}
                  additionalOption={additionalValue}
                  value={Array.isArray(filter.value) ? filter.value : []}
                  selectedLabel={
                    Array.isArray(filter.value) ? filter.value.join(", ") : ""
                  }
                  onValueChange={(value) => updateRow({ ...filter, value })}
                />
              )}
              <button
                type="button"
                aria-label={`Remove filter ${index + 1}`}
                className="hover:bg-accent focus-visible:ring-ring grid size-8 shrink-0 cursor-pointer place-items-center rounded-sm focus-visible:ring-2"
                onClick={() => {
                  if (picker) setPickerState({ status: "closed" });
                  updateDraft(
                    draft.filter((_, rowIndex) => rowIndex !== index),
                    { type: "remove" },
                  );
                }}
              >
                <X size="base" color="default" />
              </button>
            </div>
            {notice && (
              <Banner variant={notice.severity}>{notice.message}</Banner>
            )}
          </Fragment>
        );
      })}
      <div className="border-t pt-2">
        <button
          type="button"
          className="hover:bg-accent focus-visible:ring-ring flex cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-sm focus-visible:ring-2"
          onClick={() => updateDraft([...draft, {}], { type: "add" })}
        >
          <Plus size="base" color="default" />
          Add filter
        </button>
      </div>
    </fieldset>
  );
}
