"use client";

import { clsx } from "clsx";
import { cva } from "class-variance-authority";
import * as React from "react";
import { Badge } from "../Badge/Badge.pure";
import { DropdownIndicator } from "../DropdownIndicator/DropdownIndicator.pure";
import { OverflowList } from "../OverflowList/OverflowList.pure";
import { SelectDropdown } from "../internal/SelectDropdown/SelectDropdown.pure";

const inlineSelectTriggerVariants = cva(
  "text-foreground hover:text-muted-foreground focus-visible:ring-foreground/10 flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-sm leading-none font-bold outline-hidden transition-colors focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50",
);

export type InlineSelectProps<V extends string> = Pick<
  React.ComponentProps<typeof SelectDropdown<V>>,
  | "options"
  | "emptyMessage"
  | "dropdownWidth"
  | "noCapture"
  | "id"
  | "aria-describedby"
  | "aria-invalid"
  | "aria-label"
  | "disabled"
  | "onBlur"
> & {
  value: V;
  onValueChange: (value: V) => void;
  placeholder: string;
  shouldShowSelectedBadges?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
};

export function InlineSelect<V extends string>({
  value,
  options,
  onValueChange,
  placeholder,
  emptyMessage,
  dropdownWidth,
  noCapture,
  shouldShowSelectedBadges = false,
  ref,
  ...triggerProps
}: InlineSelectProps<V>) {
  const [open, setOpen] = React.useState(false);
  const flatOptions = options.flatMap((node) =>
    node.type === "group" ? node.options : [node],
  );
  const selectedOption = flatOptions.find((option) => option.value === value);
  const SelectedIcon = selectedOption?.icon;
  const label = selectedOption?.label;
  const selectedBadges = selectedOption?.badges;

  return (
    <SelectDropdown
      {...triggerProps}
      ref={ref}
      value={value}
      options={options}
      dropdownWidth={dropdownWidth}
      openState={{ open, onOpenChange: setOpen }}
      onValueChange={onValueChange}
      emptyMessage={emptyMessage}
      noCapture={noCapture}
    >
      {({ getTriggerProps }) => (
        <div className="flex w-fit max-w-full min-w-0 items-center">
          <button
            {...getTriggerProps()}
            className={inlineSelectTriggerVariants()}
          >
            {SelectedIcon && <SelectedIcon size="base" aria-hidden />}
            <span
              className={clsx(
                "shrink-0 text-left whitespace-nowrap",
                label === undefined && "text-muted-foreground",
              )}
              title={label}
            >
              {label ?? placeholder}
            </span>
            {shouldShowSelectedBadges &&
            selectedBadges &&
            selectedBadges.length > 0 ? (
              <span className="min-w-0 flex-1">
                <OverflowList
                  items={selectedBadges}
                  additionalOverflowCount={0}
                  spacing="tight"
                  minVisible={0}
                  getKey={(badge) => `${badge.text}-${badge.color ?? "filled"}`}
                  renderItem={(badge, { getItemProps }) => (
                    <span {...getItemProps()}>
                      <Badge
                        size="sm"
                        {...badge}
                        color={badge.color ?? "filled"}
                      />
                    </span>
                  )}
                  renderOverflow={({ hiddenItems, overflowItemCount }) => (
                    <span
                      className="flex shrink-0 items-center"
                      title={hiddenItems
                        .map((badge) => badge.title ?? badge.text)
                        .join(", ")}
                    >
                      <Badge
                        size="sm"
                        color="filled"
                        text={`+${overflowItemCount}`}
                      />
                    </span>
                  )}
                  trailingContent={
                    <span
                      data-select-indicator="caret"
                      className="flex shrink-0 items-center"
                    >
                      <DropdownIndicator size="sm" nudge />
                    </span>
                  }
                />
              </span>
            ) : (
              <span
                data-select-indicator="caret"
                className="flex shrink-0 items-center"
              >
                <DropdownIndicator size="sm" nudge />
              </span>
            )}
          </button>
        </div>
      )}
    </SelectDropdown>
  );
}
