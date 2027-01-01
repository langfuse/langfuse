import { operatorSelectValue } from "@/src/utils/filterOperators/operatorSelectValue";
import { parseOperatorSelectValue } from "@/src/utils/filterOperators/parseOperatorSelectValue";
import { textAndNumericOperatorOptions } from "@/src/utils/filterOperators/textAndNumericOperatorOptions";
import { draftAfterOperatorChange } from "./fns/draftAfterOperatorChange.pure";
import { type ReactNode } from "react";
import { Plus, X } from "@langfuse/icons";
import {
  filterOperators,
  normalizeLegacySessionPositionInTraceKey,
  singleFilter,
  type UiColumnDefinition,
  type FilterState,
  type SingleValueOption,
} from "@langfuse/shared";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Button } from "@/src/components/design-system/Button/Button";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { defaultFilter } from "cmdk";
import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { ControlledMultiSelectTagInput } from "@/src/components/design-system/fields/ControlledMultiSelectTagInput/ControlledMultiSelectTagInput";

export { filterMatchesColumn } from "./fns/filterMatchesColumn.pure";

type Option = {
  value: string;
  label: string;
  secondaryLabel?: string;
  count?: number;
};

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

export type FilterBuilderColumn = UiColumnDefinition & {
  /** Enables key and value suggestions for stringObject columns. */
  valueSuggestionsByKey?: Readonly<
    Record<string, readonly SingleValueOption[]>
  >;
  hiddenUnlessSelected?: boolean;
  optionsLoading?: boolean;
  notice?: { severity: "info" | "warning" | "error"; message: string };
  /** Offer suggestions and allow values outside the supplied options. */
  allowCustomValues?: boolean;
  /** A string column whose rows also offer `any of` / `none of` (`stringOptions`) with typed values. */
  multipleValues?: boolean;
};

type FilterBuilderAnalyticsEvent =
  | {
      type: "applied";
      column: string;
      filterType: FilterState[number]["type"];
      operator: FilterState[number]["operator"];
      hasKey: boolean;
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
  layout = "compact",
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
  layout?: "compact" | "indented";
  operators?: Partial<Record<keyof typeof filterOperators, readonly string[]>>;
  disabled?: boolean;
  onAnalyticsEvent?: (event: FilterBuilderAnalyticsEvent) => void;
}) {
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
    return parsed.success ? parsed.data : undefined;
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
          // Keys can contain customer data; only record whether one was used.
          hasKey: "key" in applied && Boolean(applied.key),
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

  const addFilter = () => updateDraft([...draft, {}], { type: "add" });

  return (
    <fieldset
      disabled={disabled}
      className="ph-no-capture @container/filter-editor grid min-w-0 grid-cols-[min(25%,9rem)_fit-content(20%)_6rem_minmax(0,1fr)_1.75rem] gap-y-2"
    >
      {draft.map((filter, index) => (
        <FilterRow
          key={index}
          index={index}
          filter={filter}
          column={findColumn(filter.column)}
          columns={columns}
          layout={layout}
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
      {layout === "indented" ? (
        <div className="col-span-full pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            text="Add filter"
            icon={Plus}
            onClick={addFilter}
          />
        </div>
      ) : (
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
            onClick={addFilter}
          >
            <Plus size="base" color="default" />
            Add filter
          </button>
        </div>
      )}
    </fieldset>
  );
}

const filterRowFieldWidths = {
  column: "col-start-1 row-start-1 min-w-0 @min-[32rem]/filter-editor:pr-2",
  key: "col-span-2 col-start-1 min-w-0 @min-[32rem]/filter-editor:col-span-1 @min-[32rem]/filter-editor:col-start-2 @min-[32rem]/filter-editor:row-start-1 @min-[32rem]/filter-editor:pr-2",
  operator:
    "col-start-2 row-start-1 min-w-0 @min-[32rem]/filter-editor:col-start-3 @min-[32rem]/filter-editor:pr-2",
  value:
    "col-span-2 col-start-1 min-w-0 @min-[32rem]/filter-editor:col-span-1 @min-[32rem]/filter-editor:col-start-4 @min-[32rem]/filter-editor:row-start-1 @min-[32rem]/filter-editor:pr-2",
};

const indentedFilterRowFieldWidths = {
  column: "col-span-2 col-start-2 row-start-1 min-w-0",
  columnWithKey: "col-start-2 row-start-1 min-w-0",
  key: "col-start-3 row-start-1 min-w-0",
  operator:
    "relative col-start-2 row-start-2 ml-6 min-w-0 before:pointer-events-none before:absolute before:-top-2 before:right-full before:bottom-1/2 before:w-3 before:rounded-bl-md before:border-b before:border-l before:border-border/60",
  value: "col-start-3 row-start-2 min-w-0",
};

function FilterRowField({
  children,
  width = "column",
  layout,
  hasKey,
}: {
  children: ReactNode;
  width?: keyof typeof filterRowFieldWidths;
  layout: "compact" | "indented";
  hasKey?: boolean;
}) {
  const indentedWidth = width === "column" && hasKey ? "columnWithKey" : width;
  const className =
    layout === "indented"
      ? indentedFilterRowFieldWidths[indentedWidth]
      : filterRowFieldWidths[width];
  return <div className={className}>{children}</div>;
}

function operatorNeedsNoValue(operator: string | undefined) {
  return (
    operator === "is not empty" ||
    operator === "is set" ||
    operator === "is not set" ||
    operator === "is null" ||
    operator === "is not null"
  );
}

function operatorsForColumn(
  { type, nullable, multipleValues }: FilterBuilderColumn,
  operatorsFor: (type: keyof typeof filterOperators) => readonly string[],
) {
  const base = [...operatorsFor(type)];
  if (type === "string" && multipleValues) {
    base.push(...operatorsFor("stringOptions"));
  }
  if (nullable !== true || type === "null") return base;
  for (const operator of operatorsFor("null")) {
    if (!base.includes(operator)) base.push(operator);
  }
  return base;
}

function FilterRow({
  index,
  filter,
  column,
  columns,
  layout,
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
  layout: "compact" | "indented";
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
    ? operatorsForColumn(column, getOperators).map((operator) => ({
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
  const hasKey = Boolean(
    objectColumn || categoryColumn || filter.type === "positionInTrace",
  );

  const changeColumn = ({ value: name }: Option) => {
    if (column?.name === name) return;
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
    const next = draftAfterOperatorChange({
      filterType: filter.type,
      filterValue: filter.value,
      columnType: column?.type,
      columnNullable: column?.nullable,
      selectedOperator,
      numeric,
      numericObjectValues: numericObjectValues === true,
      multipleValues: column?.type === "string" && column.multipleValues,
      operatorsFor: getOperators,
    });
    if (!next) return;
    const operator = getOperators(next.type).find(
      (operator) => operator === next.operator,
    );
    if (!operator) return;
    updateRow({
      ...filter,
      type: next.type,
      operator,
      value: next.value,
    });
  };

  return (
    <>
      <div
        className={
          layout === "indented"
            ? "col-span-full grid min-w-0 grid-cols-[3rem_minmax(7rem,1fr)_minmax(0,2fr)_1.75rem] items-center gap-2"
            : "col-span-full grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_1.75rem] items-center gap-2 @min-[32rem]/filter-editor:grid-cols-subgrid @min-[32rem]/filter-editor:gap-0"
        }
      >
        {layout === "indented" && (
          <span className="text-muted-foreground col-start-1 row-start-1 text-sm">
            {index === 0 ? "Where" : "And"}
          </span>
        )}
        <FilterRowField layout={layout} hasKey={hasKey}>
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
          <FilterRowField width="key" layout={layout}>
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
          <FilterRowField width="key" layout={layout}>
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
          <FilterRowField width="key" layout={layout}>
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
          <FilterRowField width="key" layout={layout}>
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
        <FilterRowField width="operator" layout={layout}>
          <ControlledSelectInput
            search={false}
            aria-label="Operator"
            dropdownWidth="wide"
            openState={pickerState("operator").openState}
            placeholder={layout === "indented" && !column ? "" : "Operator"}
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
        {!column && (
          <FilterRowField width="value" layout={layout}>
            <Input aria-label="Value" disabled />
          </FilterRowField>
        )}
        {column &&
          filter.type !== "null" &&
          !operatorNeedsNoValue(filter.operator) && (
            <FilterValueFields
              layout={layout}
              filter={filter}
              column={column}
              picker={pickerState("value")}
              onValueChange={(value) => updateRow({ ...filter, value })}
            />
          )}
        <button
          type="button"
          aria-label={`Remove filter ${index + 1}`}
          className={`hover:bg-accent focus-visible:ring-ring row-start-1 grid size-7 cursor-pointer place-items-center rounded-sm focus-visible:ring-2 ${layout === "indented" ? "col-start-4" : "col-start-3 @min-[32rem]/filter-editor:col-start-5"}`}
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
  layout,
  filter,
  column,
  picker,
  onValueChange,
}: {
  layout: "compact" | "indented";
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
  const date = (() => {
    if (filter.type !== "datetime") return undefined;
    if (typeof filter.value === "string") return new Date(filter.value);
    if (filter.value instanceof Date) return filter.value;
    return undefined;
  })();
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
  const typedValues =
    column?.type === "string" &&
    column.multipleValues === true &&
    filter.type === "stringOptions";
  const valueOptions = (() => {
    if (typedValues) return [];
    if (column?.type === "categoryOptions") {
      return (
        column.options.find(({ label }) => label === filter.key)?.values ?? []
      ).map((value) => ({ value, label: value }));
    }
    if (column?.type === "arrayOptions" || column?.type === "stringOptions") {
      return column.options.map(({ value, displayValue, count }) => ({
        value,
        label: displayValue ?? value,
        count,
      }));
    }
    return undefined;
  })();
  const selectedValues = Array.isArray(filter.value) ? filter.value : [];
  const allowsCustomValues =
    typedValues ||
    ((column?.type === "stringOptions" || column?.type === "arrayOptions") &&
      column.allowCustomValues);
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
    const addOption = {
      value: query,
      label: query,
      secondaryLabel: "Add value",
    };
    // Typed values only match ones already selected, and Enter picks the first
    // option: listed after "id-10", adding "id-1" would remove "id-10".
    if (typedValues) matchingValues.unshift(addOption);
    else matchingValues.push(addOption);
  }
  const emptyMessage = column?.optionsLoading
    ? "Loading values…"
    : "No values found.";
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
          <FilterRowField width="value" layout={layout}>
            {suggestStringValue ? (
              <ControlledSelectInput
                aria-label="Value"
                placeholder="Value"
                {...searchableOptions(
                  valueSuggestions.map(({ value, displayValue, count }) => ({
                    value,
                    label: displayValue ?? value,
                    count,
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
        <FilterRowField width="value" layout={layout}>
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
        <FilterRowField width="value" layout={layout}>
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
        <FilterRowField width="value" layout={layout}>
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
        <FilterRowField width="value" layout={layout}>
          <ControlledMultiSelectTagInput
            dropdownWidth="wide"
            openState={picker.openState}
            aria-label="Values"
            placeholder="Value"
            search={{
              placeholder: typedValues ? "Add value" : "Search values",
              enterRequiresText: typedValues,
              ...picker.searchState,
            }}
            selectAllLabel={query || typedValues ? undefined : "Select all"}
            emptyMessage={typedValues ? undefined : emptyMessage}
            options={matchingValues}
            value={selectedOptions}
            noCapture
            onValueChange={(options) => {
              onValueChange(options.map(({ value }) => value));
              if (typedValues) picker.searchState.onValueChange("");
            }}
          />
        </FilterRowField>
      )}
    </>
  );
}
