"use client";

import { useState, type Ref } from "react";
import { defaultFilter } from "cmdk";
import {
  ControlledMultiSelectInput,
  type ControlledMultiSelectInputProps,
} from "../ControlledMultiSelectInput/ControlledMultiSelectInput.pure";

export function MultiSelectInput<V extends string>({
  options,
  value,
  selectAllLabel,
  getAdditionalOption,
  ...props
}: Omit<
  ControlledMultiSelectInputProps<V>,
  "selectAll" | "additionalOption" | "openState" | "searchState"
> & {
  ref?: Ref<HTMLButtonElement>;
  selectAllLabel?: string;
  getAdditionalOption?: (context: {
    query: string;
  }) => ControlledMultiSelectInputProps<V>["additionalOption"];
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const query = search.trim();
  const availableOptions: typeof options = getAdditionalOption
    ? [
        ...options,
        ...value
          .filter(
            (selected) => !options.some((option) => option.value === selected),
          )
          .map((selected) => ({ value: selected, label: selected })),
      ]
    : options;
  const candidate = getAdditionalOption?.({ query });
  const additionalOption =
    candidate &&
    !availableOptions.some((option) => option.value === candidate.value)
      ? candidate
      : undefined;
  const results = query
    ? availableOptions
        .map((option) => ({
          option,
          rank: defaultFilter!(option.value.trim(), query, [
            option.label.trim(),
            ...(option.secondaryLabel ? [option.secondaryLabel.trim()] : []),
          ]),
        }))
        .filter(({ rank }) => rank > 0)
        .sort((a, b) => b.rank - a.rank)
        .map(({ option }) => option)
    : availableOptions;
  return (
    <ControlledMultiSelectInput
      {...props}
      value={value}
      options={results}
      additionalOption={additionalOption}
      selectAll={
        selectAllLabel && !query
          ? {
              label: selectAllLabel,
              values: options
                .filter((option) => !option.disabled)
                .map((option) => option.value),
            }
          : undefined
      }
      openState={{ open, onOpenChange: setOpen }}
      searchState={{ value: search, onValueChange: setSearch }}
    />
  );
}
