import { useState } from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../.storybook/preview";
import { CategoricalFacet } from "./data-table-controls";

const meta = preview.meta({ component: CategoricalFacet });

export const TestLoadErrorWithSelectedValues = meta.story({
  name: "(Test) Load Error Keeps Selected Values",
  args: {
    label: "User ID",
    filterKey: "userId",
    expanded: true,
    loading: false,
    options: [],
    counts: new Map(),
    value: ["user-a", "user-b"],
    onChange: fn(),
    isActive: true,
    isDisabled: false,
    onReset: fn(),
    hasLoadError: true,
    onRetry: fn(),
  },
  render: (args) => {
    const [selected, setSelected] = useState<string[]>(args.value);
    return (
      <div className="w-72">
        <AccordionPrimitive.Root type="multiple" value={[args.filterKey]}>
          <CategoricalFacet
            {...args}
            value={selected}
            isActive={selected.length > 0}
            onChange={setSelected}
            onReset={() => setSelected([])}
          />
        </AccordionPrimitive.Root>
      </div>
    );
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Couldn't load values")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Retry" })).toBeVisible();

    const userA = canvas.getByRole("checkbox", { name: /user-a/ });
    const userB = canvas.getByRole("checkbox", { name: /user-b/ });
    await expect(userA).toBeChecked();
    await expect(userB).toBeChecked();

    await userEvent.click(userA);
    await expect(userA).not.toBeChecked();
    await expect(userB).toBeChecked();
    await expect(canvas.getByText("Couldn't load values")).toBeVisible();

    await userEvent.click(userB);
    await expect(
      canvas.queryByRole("checkbox", { name: /user-a/ }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("checkbox", { name: /user-b/ }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByText("No options found"),
    ).not.toBeInTheDocument();
    await expect(canvas.getByText("Couldn't load values")).toBeVisible();
  },
});
