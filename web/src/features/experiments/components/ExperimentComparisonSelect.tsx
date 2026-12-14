import { type ComponentProps, useState } from "react";
import { ControlledMultiSelectTagInput } from "@/src/components/design-system/fields/ControlledMultiSelectTagInput/ControlledMultiSelectTagInput";
import { MAX_SELECTED_EXPERIMENTS } from "@/src/features/experiments/constants/comparison";

type TagInputProps = ComponentProps<
  typeof ControlledMultiSelectTagInput<string>
>;

type ExperimentComparisonSelectProps = Pick<
  TagInputProps,
  "value" | "onValueChange"
> & {
  onAfterOpenChange?: (open: boolean) => void;
  groups: NonNullable<TagInputProps["groups"]>;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  isLoading: boolean;
  selectionLimitReached: boolean;
};

export function ExperimentComparisonSelect({
  groups,
  searchQuery,
  onSearchChange,
  isLoading,
  selectionLimitReached,
  onAfterOpenChange,
  ...selection
}: ExperimentComparisonSelectProps) {
  const [open, setOpen] = useState(false);
  return (
    <ControlledMultiSelectTagInput
      {...selection}
      openState={{
        open,
        onOpenChange: (nextOpen) => {
          setOpen(nextOpen);
          onAfterOpenChange?.(nextOpen);
        },
      }}
      groups={groups}
      prefix={{ label: "Compare" }}
      dropdownWidth="extra-wide"
      search={{
        placeholder: "Search experiments...",
        value: searchQuery,
        onValueChange: onSearchChange,
      }}
      emptyMessage="No experiments found"
      loading={isLoading ? { message: "Loading experiments..." } : undefined}
      placeholder={
        selectionLimitReached
          ? `Max ${MAX_SELECTED_EXPERIMENTS} experiments`
          : "Search experiments..."
      }
    />
  );
}
