import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationsEmptyState } from "./HaloAutomationsEmptyState";

const meta = preview.meta({
  component: HaloAutomationsEmptyState,
  title: "Features/Halo Automations/HaloAutomationsEmptyState",
});

export default meta;

export const Default = meta.story({
  args: {
    canManage: true,
    onCreateAutomation: fn(),
  },
  play: async ({ args, canvas }) => {
    const button = canvas.getByRole("button", { name: "Create automation" });
    await expect(button).toBeVisible();
    await userEvent.click(button);
    await expect(args.onCreateAutomation).toHaveBeenCalledTimes(1);
  },
});

export const ReadOnly = meta.story({
  args: {
    canManage: false,
    onCreateAutomation: fn(),
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("button", { name: "Create automation" }),
    ).not.toBeInTheDocument();
  },
});
