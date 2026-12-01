import { useState, type ReactNode } from "react";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider";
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
import { ControlledMultiSelectTagInput } from "../ControlledMultiSelectTagInput/ControlledMultiSelectTagInput";

// Numeric and text operators share a picker, so their equality values must differ.
const NUMERIC_OPTION_PREFIX = "number:";

const operatorSelectValue = (numeric: boolean, operator: string): string =>
  numeric ? `${NUMERIC_OPTION_PREFIX}${operator}` : operator;

const parseOperatorSelectValue = (
  value: string,
): { numeric: boolean; operator: string } =>
  value.startsWith(NUMERIC_OPTION_PREFIX)
    ? { numeric: true, operator: value.slice(NUMERIC_OPTION_PREFIX.length) }
    : { numeric: false, operator: value };

type OperatorOption<T extends string> = { value: T; label: string };

// Unquoted values cannot distinguish 2 from "2". Offer numeric equality only
// when the current filter already uses it.
const textAndNumericOperatorOptions = <T extends string>(
  textOptions: readonly OperatorOption<T>[],
  numericOptions: readonly OperatorOption<string>[],
  keepNumericEquals: boolean,
): OperatorOption<string>[] => [
  ...textOptions,
  ...numericOptions
    .filter((option) => option.value !== "=" || keepNumericEquals)
    .map((option) => ({
      value: operatorSelectValue(true, option.value),
      label: option.value === "=" ? `${option.label} (number)` : option.label,
    })),
];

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
  /** Offer suggestions and allow values outside the supplied options. */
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
  pickerState: FilterPickerState;
  onPickerStateChange: (state: FilterPickerState) => void;
  onDraftChange: (
    draft: FilterDraft[],
    result: { validFilters: FilterState },
  ) => void;
  columns: readonly FilterBuilderColumn[];
  operators?: Partial<Record<keyof typeof filterOperators, readonly string[]>>;
  disabled?: boolean;
  onAnalyticsEvent?: (event: FilterBuilderAnalyticsEvent) => void;
}) {
  const [optionLayer, setOptionLayer] = useState<HTMLDivElement | null>(null);
  const picker = pickerState.status === "open" ? pickerState : null;
  const findColumn = (identifier: string | undefined) =>
    columns.find((column) => column.name === identifier) ??
    columns.find(
      (column) =>
        identifier !== undefined &&
        (column.id === identifier || column.aliases?.includes(identifier)),
    );

  const getOperators = (type: keyof typeof filterOperators) =>
    filterOperators[type].filter((operator) => {
      if (!operatorOverrides) return true;
      return operatorOverrides[type]?.includes(operator) ?? false;
    });

  const parseFilter = (filter: FilterDraft) => {
    const parsed = singleFilter.safeParse(filter);
    if (!parsed.success) return undefined;
    const column = findColumn(parsed.data.column);
    if (
      column?.type !== parsed.data.type &&
      !(
        column?.type === "stringObject" &&
        column.numericValues &&
        parsed.data.type === "numberObject"
      )
    ) {
      return undefined;
    }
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
    <fieldset
      disabled={disabled}
      className="ph-no-capture grid min-w-0 grid-cols-[fit-content(12rem)_fit-content(10rem)_fit-content(12rem)_minmax(0,1fr)_2rem] gap-y-2"
    >
      <PopoverLayerProvider container={optionLayer}>
        {draft.map((filter, index) => (
          <FilterRow
            key={index}
            index={index}
            filter={filter}
            column={findColumn(filter.column)}
            columns={columns}
            getOperators={getOperators}
            picker={picker?.rowIndex === index ? picker : null}
            setPickerState={onPickerStateChange}
            updateRow={(next) =>
              updateDraft(
                draft.map((row, rowIndex) => (rowIndex === index ? next : row)),
                { type: "edit", index },
              )
            }
            onRemove={() => {
              if (picker) onPickerStateChange({ status: "closed" });
              updateDraft(
                draft.filter((_, rowIndex) => rowIndex !== index),
                { type: "remove" },
              );
            }}
          />
        ))}
        <div
          className={
            draft.length > 0
              ? "col-span-full border-t pt-2"
              : "col-span-full border-t-0"
          }
        >
          <button
            type="button"
            className="hover:bg-accent focus-visible:ring-ring flex cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-sm focus-visible:ring-2"
            onClick={() => updateDraft([...draft, {}], { type: "add" })}
          >
            <Plus size="base" color="default" />
            Add filter
          </button>
        </div>
      </PopoverLayerProvider>
      <div ref={setOptionLayer} className="contents" />
    </fieldset>
  );
}

const filterRowFieldWidths = {
  column: "col-start-1 min-w-0 pr-2",
  key: "col-start-2 min-w-0 pr-2",
  operator: "col-start-3 min-w-0 pr-2",
  // The zero-height item gives the popup a preferred width without fixing the field width.
  value: "col-start-4 min-w-0 pr-2 before:block before:w-40 before:max-w-full",
  categorical:
    "col-start-4 min-w-0 pr-2 before:block before:w-64 before:max-w-full",
};

function FilterRowField({
  children,
  width = "column",
}: {
  children: ReactNode;
  width?: keyof typeof filterRowFieldWidths;
}) {
  return <div className={filterRowFieldWidths[width]}>{children}</div>;
}

function operatorNeedsNoValue(operator: FilterDraft["operator"]) {
  return (
    operator === "is not empty" ||
    operator === "is set" ||
    operator === "is not set"
  );
}

function FilterRow({
  index,
  filter,
  column,
  columns,
  getOperators,
  picker,
  setPickerState,
  updateRow,
  onRemove,
}: {
  index: number;
  filter: FilterDraft;
  column: FilterBuilderColumn | undefined;
  columns: readonly FilterBuilderColumn[];
  getOperators: (
    type: keyof typeof filterOperators,
  ) => readonly NonNullable<FilterDraft["operator"]>[];
  picker: Extract<FilterPickerState, { status: "open" }> | null;
  setPickerState: (state: FilterPickerState) => void;
  updateRow: (filter: FilterDraft) => void;
  onRemove: () => void;
}) {
  const pickerState = (field: NonNullable<typeof picker>["field"]) => {
    const active = picker?.field === field ? picker : null;
    const onOpenChange = (open: boolean) => {
      if (!open) {
        if (active) setPickerState({ status: "closed" });
        return;
      }
      if (active) return;
      const next = { status: "open" as const, rowIndex: index, search: "" };
      if (field === "value") {
        if (column) setPickerState({ ...next, field, columnId: column.id });
        return;
      }
      setPickerState({ ...next, field });
    };
    return {
      openState: { open: active !== null, onOpenChange },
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
  const numericObjectValues =
    column?.type === "stringObject" && column.numericValues;
  const operators = column
    ? getOperators(column.type).map((operator) => ({
        value: operator,
        label: operator,
      }))
    : [];
  const operatorOptions = numericObjectValues
    ? textAndNumericOperatorOptions(
        operators,
        getOperators("numberObject").map((operator) => ({
          value: operator,
          label: operator,
        })),
        filter.type === "numberObject" && filter.operator === "=",
      )
    : operators;
  const position = normalizeLegacySessionPositionInTraceKey(filter.key);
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
    column?.type === "stringObject" ? column.valueSuggestionsByKey : undefined;
  const suggestStringObject = suggestedValues !== undefined;
  const categoryColumn =
    column?.type === "categoryOptions" ? column : undefined;

  const changeColumn = ({ value: name }: Option) => {
    const selected = columns.find((column) => column.name === name);
    if (!selected) return;
    const operator = getOperators(selected.type)[0];
    if (!operator) return;
    let value: FilterDraft["value"];
    if (selected.type === "null" || operatorNeedsNoValue(operator)) {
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
      key: selected.type === "positionInTrace" ? "last" : undefined,
      value,
    });
  };

  const changeOperator = ({ value }: Option) => {
    if (!operatorOptions.some((option) => option.value === value)) return;
    const { numeric, operator: selectedOperator } =
      parseOperatorSelectValue(value);
    let type = filter.type;
    if (numericObjectValues) {
      type = numeric ? "numberObject" : "stringObject";
    }
    const operatorType = type ?? column?.type;
    if (!operatorType) return;
    const operator = getOperators(operatorType).find(
      (operator) => operator === selectedOperator,
    );
    if (!operator) return;
    const previousValue = type === filter.type ? filter.value : undefined;
    updateRow({
      ...filter,
      type,
      operator,
      value: operatorNeedsNoValue(operator) ? "" : previousValue,
    });
  };

  return (
    <>
      <div className="col-span-full grid grid-cols-subgrid items-center">
        <FilterRowField width="key">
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
            onValueChange={changeColumn}
          />
        </FilterRowField>
        {suggestStringObject && (
          <FilterRowField width="key">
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
                customOption(pickerState("key").searchState.value.trim()),
              )}
              openState={pickerState("key").openState}
              search={{
                placeholder: "Search keys",
                ...pickerState("key").searchState,
              }}

              noCapture
              onValueChange={({ value: key }) => updateRow({ ...filter, key })}
            />
          </FilterRowField>
        )}
        {!suggestStringObject && (categoryColumn || keyOptions.length > 0) && (
          <FilterRowField width="key">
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
          </FilterRowField>
        )}
        {!suggestStringObject && objectColumn && keyOptions.length === 0 && (
          <FilterRowField width="key">
            <Input
              aria-label={keyLabel}
              placeholder={keyLabel}
              value={filter.key ?? ""}
              noCapture
              onChange={(event) =>
                updateRow({ ...filter, key: event.target.value })
              }
            />
          </FilterRowField>
        )}
        {filter.type === "positionInTrace" && (
          <FilterRowField>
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
          </FilterRowField>
        )}
        <FilterRowField width="operator">
          <ControlledSelectInput
            search={false}
            aria-label="Operator"
            openState={pickerState("operator").openState}
            placeholder="Operator"
            {...fixedOptions(
              operatorOptions,
              operatorSelectValue(
                !!numericObjectValues && filter.type === "numberObject",
                filter.operator ?? "",
              ),
            )}
            disabled={!column || operatorOptions.length === 0}
            onValueChange={changeOperator}
          />
        </FilterRowField>
        <FilterValueFields
          filter={filter}
          column={column}
          picker={pickerState("value")}
          onValueChange={(value) => updateRow({ ...filter, value })}
        />
        <button
          type="button"
          aria-label={`Remove filter ${index + 1}`}
          className="hover:bg-accent focus-visible:ring-ring col-start-5 grid size-8 cursor-pointer place-items-center rounded-sm focus-visible:ring-2"
          onClick={onRemove}
        >
          <X size="base" color="default" />
        </button>
      </div>
      {notice && (
        <div className="col-span-full min-w-0">
          <Banner variant={notice.severity}>{notice.message}</Banner>
        </div>
      )}
    </>
  );
}

function customOption(query: string) {
  return query
    ? { value: query, label: query, secondaryLabel: "Use custom value" }
    : undefined;
}

function FilterValueFields({
  filter,
  column,
  picker,
  onValueChange,
}: {
  filter: FilterDraft;
  column: FilterBuilderColumn | undefined;
  picker: {
    openState: React.ComponentProps<typeof ControlledSelectInput>["openState"];
    searchState: { value: string; onValueChange: (value: string) => void };
  };
  onValueChange: (value: FilterDraft["value"]) => void;
}) {
  const position = normalizeLegacySessionPositionInTraceKey(filter.key);
  const needsOrdinal = position === "nthFromStart" || position === "nthFromEnd";
  const numberColumn = column?.type === "number" ? column : undefined;
  const date = filter.value instanceof Date ? filter.value : undefined;
  const suggestedValues =
    column?.type === "stringObject" ? column.valueSuggestionsByKey : undefined;
  const metadataKey = filter.key ?? "";
  const metadataSuggestions =
    suggestedValues && Object.hasOwn(suggestedValues, metadataKey)
      ? suggestedValues[metadataKey]
      : undefined;
  const stringSuggestions =
    column?.type === "string" && column.allowCustomValues
      ? column.options
      : undefined;
  const valueSuggestions = stringSuggestions ?? metadataSuggestions ?? [];
  const suggestStringValue =
    suggestedValues !== undefined || !!stringSuggestions;
  const valueOptions = (() => {
    if (column?.type === "categoryOptions") {
      return (
        column.options.find(({ label }) => label === filter.key)?.values ?? []
      ).map((value) => ({ value, label: value }));
    }
    if (column?.type === "arrayOptions" || column?.type === "stringOptions") {
      return column.options.map(({ value, displayValue }) => ({
        value,
        label: displayValue ?? value,
      }));
    }
    return undefined;
  })();
  const selectedValues = Array.isArray(filter.value) ? filter.value : [];
  const allowsCustomValues =
    (column?.type === "stringOptions" || column?.type === "arrayOptions") &&
    column.allowCustomValues;
  const multiOptions = valueOptions ?? [];
  const availableOptions = allowsCustomValues
    ? [
        ...multiOptions,
        ...selectedValues
          .filter(
            (value) => !multiOptions.some((option) => option.value === value),
          )
          .map((value) => ({ value, label: value })),
      ]
    : multiOptions;
  const query = picker.searchState.value.trim();
  const matchingValues = matchingOptions(availableOptions, query);
  if (
    allowsCustomValues &&
    query &&
    !availableOptions.some(({ value }) => value === query)
  ) {
    matchingValues.push({
      value: query,
      label: query,
      secondaryLabel: "Add value",
    });
  }
  const selectedOptions = selectedValues.map(
    (value) =>
      availableOptions.find((option) => option.value === value) ?? {
        value,
        label: value,
      },
  );

  return (
    <>
      {(filter.type === "string" || filter.type === "stringObject") &&
        !operatorNeedsNoValue(filter.operator) && (
          <FilterRowField width="value">
            {suggestStringValue ? (
              <ControlledSelectInput
                aria-label="Value"
                placeholder="Value"
                {...searchableOptions(
                  valueSuggestions.map(({ value, displayValue }) => ({
                    value,
                    label: displayValue ?? value,
                    secondaryLabel:
                      column?.id === "evaluatorId" && displayValue
                        ? value
                        : undefined,
                  })),
                  typeof filter.value === "string" ? filter.value : "",
                  picker.searchState.value,
                  customOption(picker.searchState.value.trim()),
                )}
                openState={picker.openState}
                search={{
                  placeholder: "Search values",
                  ...picker.searchState,
                }}

                noCapture
                onValueChange={({ value }) => onValueChange(value)}
              />
            ) : (
              <Input
                aria-label="Value"
                placeholder="Value"
                value={typeof filter.value === "string" ? filter.value : ""}
                noCapture
                onChange={(event) => onValueChange(event.target.value)}
              />
            )}
          </FilterRowField>
        )}
      {(filter.type === "number" ||
        filter.type === "numberObject" ||
        (filter.type === "positionInTrace" && needsOrdinal)) && (
        <FilterRowField width="value">
          <Input
            aria-label="Value"
            placeholder="Value"
            type="number"
            min={filter.type === "positionInTrace" ? 1 : numberColumn?.min}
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
              onValueChange(valid ? value : undefined);
            }}
          />
        </FilterRowField>
      )}
      {filter.type === "datetime" && (
        <FilterRowField width="value">
          <Input
            aria-label="Date and time"
            type="datetime-local"
            step={1}
            noCapture
            value={
              date && Number.isFinite(date.getTime())
                ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
                    .toISOString()
                    .slice(0, 19)
                : ""
            }
            onChange={(event) => {
              const input = event.target.value;
              onValueChange(input ? new Date(input) : undefined);
            }}
          />
        </FilterRowField>
      )}
      {(filter.type === "booleanObject" || filter.type === "boolean") && (
        <FilterRowField width="value">
          <ControlledSelectInput
            search={false}
            aria-label="Value"
            placeholder="Value"
            openState={picker.openState}
            {...fixedOptions(
              [
                { value: "true", label: "true" },
                { value: "false", label: "false" },
              ],
              typeof filter.value === "boolean" ? String(filter.value) : "",
            )}
            noCapture
            onValueChange={({ value }) => onValueChange(value === "true")}
          />
        </FilterRowField>
      )}
      {valueOptions && (
        <FilterRowField width="categorical">
          <ControlledMultiSelectTagInput
            dropdownWidth="wide"
            openState={picker.openState}
            aria-label="Values"
            placeholder="Value"
            search={{ placeholder: "Search values", ...picker.searchState }}
            selectAllLabel={query ? undefined : "Select all"}
            emptyMessage={
              column?.optionsLoading ? "Loading values…" : "No values found."
            }
            options={matchingValues}
            value={selectedOptions}
            onValueChange={(options) =>
              onValueChange(options.map(({ value }) => value))
            }
          />
        </FilterRowField>
      )}
    </>
  );
}
