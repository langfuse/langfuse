"use client";

import * as React from "react";

import { filterCommandOption } from "@/src/fns/filterCommandOption";
import {
  AsyncMultiSelectTagInput,
  type MultiSelectTagOption,
} from "../AsyncMultiSelectTagInput/AsyncMultiSelectTagInput";

type MultiSelectTagInputProps<V extends string> = Omit<
  Extract<
    React.ComponentProps<typeof AsyncMultiSelectTagInput<V>>,
    { options: MultiSelectTagOption<V>[] }
  >,
  "value" | "onValueChange" | "search" | "loading" | "groups"
> & {
  value: V[];
  onValueChange: (newValue: V[]) => void;
  searchPlaceholder: string;
};

/** Filters `options` locally as the user types. */
export function MultiSelectTagInput<V extends string>({
  value,
  options,
  onValueChange,
  searchPlaceholder,
  selectAllLabel,
  ...props
}: MultiSelectTagInputProps<V>) {
  const [searchValue, setSearchValue] = React.useState("");
  const query = searchValue.trim();
  const selected = value.map(
    (selectedValue) =>
      options.find((option) => option.value === selectedValue) ?? {
        value: selectedValue,
        label: selectedValue,
      },
  );

  const handleValueChange = (newValue: MultiSelectTagOption<V>[]) =>
    onValueChange(newValue.map((option) => option.value));

  return (
    <AsyncMultiSelectTagInput
      {...props}
      value={selected}
      options={query ? rankOptions(options, query) : options}
      onValueChange={handleValueChange}
      // Selecting all while a search hides some options would be ambiguous.
      selectAllLabel={query ? undefined : selectAllLabel}
      search={{
        placeholder: searchPlaceholder,
        value: searchValue,
        onValueChange: setSearchValue,
      }}
    />
  );
}

/** Options matching the query, best match first. */
function rankOptions<V extends string>(
  options: MultiSelectTagOption<V>[],
  query: string,
) {
  const rank = (option: MultiSelectTagOption<V>) =>
    filterCommandOption(option.value || option.label, query, [
      option.label,
      ...(option.secondaryLabel ? [option.secondaryLabel] : []),
    ]);
  return options
    .map((option) => ({ option, score: rank(option) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ option }) => option);
}
