import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { fn } from "storybook/test";
import preview from "@/.storybook/preview";
import { FilterInput } from "./FilterInput";

const meta = preview.meta({
  component: FilterInput,
  render: function Render(args) {
    const [value, setValue] = useState<FilterState>(args.value);

    return (
      <div className="w-fit">
        <FilterInput
          {...args}
          value={value}
          onChange={(filters) => {
            setValue(filters);
            args.onChange(filters);
          }}
        />
      </div>
    );
  },
});

export const Default = meta.story({
  args: {
    onChange: fn(),
    aiFilterGeneration: false,
    columns: [
      { id: "name", name: "Name", type: "string", internal: "name" },
      { id: "tokens", name: "Tokens", type: "number", internal: "tokens" },
    ],
    value: [{ column: "name", type: "string", operator: "=", value: "Chat" }],
  },
});
