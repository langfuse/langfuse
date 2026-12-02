import { fn } from "storybook/test";
import { useArgs } from "storybook/preview-api";
import { type ComponentProps } from "react";

import preview from "../../../../../.storybook/preview";
import { ControlledMultiSelectTagInput } from "./ControlledMultiSelectTagInput";

const meta = preview.meta({ component: ControlledMultiSelectTagInput });

type TagInputProps = ComponentProps<
  typeof ControlledMultiSelectTagInput<string>
>;

function StatefulTagInput(args: TagInputProps) {
  const [, updateArgs] = useArgs<TagInputProps>();
  return (
    <ControlledMultiSelectTagInput
      {...args}
      openState={{
        ...args.openState,
        onOpenChange: (open) => {
          updateArgs({ openState: { ...args.openState, open } });
          args.openState.onOpenChange(open);
        },
      }}
    />
  );
}

const options = [
  { value: "ada", label: "Ada Andersen" },
  {
    value: "ben",
    label: "Ben Hoffmann",
    secondaryLabel: "Has a budget",
    disabled: true,
  },
  { value: "chloe", label: "Chloe Okafor" },
];

export const Default = meta.story({
  args: {
    value: [options[0]!],
    options,
    onValueChange: fn(),
    openState: { open: false, onOpenChange: fn() },
    placeholder: "Select users",
    search: { placeholder: "Search…", value: "", onValueChange: fn() },
    emptyMessage: "No matches.",
    "aria-label": "Users",
  },
  render: StatefulTagInput,
});

export const Loading = meta.story({
  args: {
    ...Default.input.args,
    options: [],
    search: { placeholder: "Search…", value: "ros", onValueChange: fn() },
    loading: { message: "Loading…" },
  },
  render: StatefulTagInput,
});
