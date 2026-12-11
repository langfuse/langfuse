"use client";

import { clsx } from "clsx";
import * as React from "react";
import { defaultFilter } from "cmdk";
import { Badge } from "../../Badge/Badge";
import { ControlledSelectInput } from "../ControlledSelectInput/ControlledSelectInput";
import { SelectDropdown } from "../internal/SelectDropdown/SelectDropdown";
import { SelectControl } from "../internal/SelectControl/SelectControl";

type ControlledProps<V extends string> = React.ComponentProps<
  typeof ControlledSelectInput<V>
>;
type SelectOption<V extends string> = Extract<
  ControlledProps<V>["options"][number],
  { value: V }
>;

type SelectInputProps<V extends string> = Pick<
  ControlledProps<V>,
  | "options"
  | "emptyMessage"
  | "id"
  | "aria-describedby"
  | "aria-invalid"
  | "aria-label"
  | "disabled"
  | "onBlur"
  | "variant"
  | "shouldShowSelectedBadges"
> & {
  value: V;
  onValueChange: (value: V) => void;
  prefix?: React.ComponentProps<typeof ControlledSelectInput<V>>["prefix"];
  clearAction?: { label: string; onClear: () => void };
  placeholder: string;
  search?: { placeholder: string };
  /** Popup alignment for searchable selects. */
  align?: React.ComponentProps<typeof ControlledSelectInput<V>>["align"];
  dropdownWidth?: React.ComponentProps<
    typeof ControlledSelectInput<V>
  >["dropdownWidth"];
  /** Keeps the portaled option list out of session replay. */
  noCapture?: boolean;
  /** Pure resolver; the query is trimmed and empty when search is disabled. */
  getAdditionalOption?: (context: {
    query: string;
  }) => SelectOption<V> | undefined;
  error?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
};

export function SelectInput<V extends string>({
  value,
  options,
  onValueChange,
  placeholder,
  emptyMessage,
  noCapture,
  getAdditionalOption,
  search,
  align,
  dropdownWidth,
  error,
  prefix,
  clearAction,
  variant,
  shouldShowSelectedBadges = false,
  ref,
  ...triggerProps
}: SelectInputProps<V>) {
  const [open, setOpen] = React.useState(false);
  const [searchValue, setSearchValue] = React.useState("");
  const openState = { open, onOpenChange: setOpen };
  const [selectedAdditionalOption, setSelectedAdditionalOption] =
    React.useState<NonNullable<SelectOption<V> | undefined>>();
  const query = search ? searchValue.trim() : "";
  const flatOptions = options.flatMap((node) =>
    node.type === "group" ? node.options : [node],
  );
  const candidate = getAdditionalOption?.({ query });
  const additionalOption =
    candidate && !flatOptions.some((option) => option.value === candidate.value)
      ? candidate
      : undefined;

  const selectedOption = [
    ...flatOptions,
    additionalOption,
    selectedAdditionalOption,
  ].find((option) => option?.value === value);
  const clear = value ? clearAction : undefined;

  if (!search) {
    const SelectedIcon = selectedOption?.icon;
    const label =
      selectedOption?.label ??
      (getAdditionalOption && value ? value : undefined);
    const selectedBadges = selectedOption?.badges;
    return (
      <SelectDropdown
        {...triggerProps}
        ref={ref}
        value={value}
        options={options}
        customOption={additionalOption}
        dropdownWidth={dropdownWidth}
        openState={openState}
        onValueChange={onValueChange}
        emptyMessage={emptyMessage}
        noCapture={noCapture}
      >
        {({ getTriggerProps }) => (
          <SelectControl
            error={error}
            disabled={triggerProps.disabled}
            prefix={prefix}
            variant={variant}
            clear={clear}
          >
            <button {...getTriggerProps()}>
              {SelectedIcon && <SelectedIcon size="base" aria-hidden />}
              <span
                className={clsx(
                  "min-w-0 flex-1 truncate text-left",
                  label === undefined && "text-muted-foreground",
                )}
                title={label}
              >
                {label ?? placeholder}
              </span>
              {shouldShowSelectedBadges &&
                selectedBadges &&
                selectedBadges.length > 0 && (
                  <span className="flex shrink-0 items-center gap-1">
                    {selectedBadges.map((badge, index) => (
                      <Badge
                        key={index}
                        size="sm"
                        {...badge}
                        color={badge.color ?? "filled"}
                      />
                    ))}
                  </span>
                )}
            </button>
          </SelectControl>
        )}
      </SelectDropdown>
    );
  }

  // cmdk exports this function, but types it as its optional `filter` prop.
  const rank = (option: (typeof flatOptions)[number]) =>
    defaultFilter!(option.value.trim(), searchValue.trim(), [
      option.label.trim(),
    ]);
  const filteredOptions = query
    ? options
        .flatMap<ControlledProps<V>["options"][number]>((node) => {
          if (node.type === "group") {
            const items = node.options
              .filter((option) => rank(option) > 0)
              .sort((a, b) => rank(b) - rank(a));
            return items.length > 0 ? [{ ...node, options: items }] : [];
          }
          return rank(node) > 0 ? [node] : [];
        })
        .sort((a, b) => {
          const aRank =
            a.type === "group" ? Math.max(...a.options.map(rank)) : rank(a);
          const bRank =
            b.type === "group" ? Math.max(...b.options.map(rank)) : rank(b);
          return bRank - aRank;
        })
    : options;

  return (
    <ControlledSelectInput
      {...triggerProps}
      ref={ref}
      openState={openState}
      noCapture={noCapture}
      value={
        selectedOption ??
        (getAdditionalOption && value ? { value, label: value } : null)
      }
      options={
        additionalOption
          ? [...filteredOptions, additionalOption]
          : filteredOptions
      }
      onValueChange={(option) => {
        setSelectedAdditionalOption(
          option.value === additionalOption?.value
            ? additionalOption
            : undefined,
        );
        onValueChange(option.value);
      }}
      placeholder={placeholder}
      emptyMessage={emptyMessage}
      align={align}
      dropdownWidth={dropdownWidth}
      search={{
        placeholder: search.placeholder,
        value: searchValue,
        onValueChange: setSearchValue,
      }}
      error={error}
      prefix={prefix}
      variant={variant}
      shouldShowSelectedBadges={shouldShowSelectedBadges}
      clearAction={clear}
    />
  );
}
