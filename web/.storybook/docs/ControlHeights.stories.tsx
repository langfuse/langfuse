import { type ReactNode } from "react";
import { Plus } from "@langfuse/icons";
import { expect } from "storybook/test";

import preview from "../preview";
import { Button } from "../../src/components/design-system/Button/Button";
import { IconButton } from "../../src/components/design-system/IconButton/IconButton";
import { Input } from "../../src/components/design-system/fields/Input/Input";
import { SwitchInput } from "../../src/components/design-system/SwitchInput/SwitchInput";
import { Tabs } from "../../src/components/design-system/Tabs/Tabs";
import { Toggle } from "../../src/components/design-system/Toggle/Toggle";

const meta = preview.meta({
  tags: ["!dev"],
});

const controls: { name: string; control: ReactNode }[] = [
  {
    name: "Button",
    control: <Button variant="outline" text="Save" />,
  },
  {
    name: "IconButton",
    control: <IconButton icon={Plus} label="Add" size="md" variant="outline" />,
  },
  {
    name: "Inset Tabs",
    control: (
      <Tabs defaultValue="one">
        <Tabs.List variant="inset" size="md" aria-label="Example views">
          <Tabs.Trigger value="one" label="List" />
          <Tabs.Trigger value="two" label="Grid" />
        </Tabs.List>
      </Tabs>
    ),
  },
  {
    name: "Toggle",
    control: <Toggle aria-label="Toggle typography">Aa</Toggle>,
  },
  {
    name: "SwitchInput",
    control: <SwitchInput id="control-row-switch" description="Enabled" />,
  },
];

export const ControlRow = meta.story({
  name: "32px Control Row",
  render: () => (
    <div className="flex flex-wrap items-center gap-4">
      <div className="bg-muted flex w-44 flex-col gap-1 rounded-md p-3">
        <label
          htmlFor="control-row-input"
          className="text-muted-foreground text-xs"
        >
          Reference field · Input
        </label>
        <div data-height-control="Input">
          <Input id="control-row-input" placeholder="Filter by name" />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        {controls.map(({ name, control }) => (
          <div key={name} className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs">{name}</span>
            <div data-height-control={name}>{control}</div>
          </div>
        ))}
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const name of ["Input", ...controls.map(({ name }) => name)]) {
      const target = canvasElement.querySelector(
        `[data-height-control="${name}"] > :first-child`,
      );
      if (!target) throw new Error(`Missing control: ${name}`);

      await expect(
        target.getBoundingClientRect().height,
        `${name} should be 32px tall`,
      ).toBe(32);
    }
  },
});
