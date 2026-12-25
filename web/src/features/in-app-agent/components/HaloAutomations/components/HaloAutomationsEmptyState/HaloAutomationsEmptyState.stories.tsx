import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationsEmptyState } from "./HaloAutomationsEmptyState";

const meta = preview.meta({
  component: HaloAutomationsEmptyState,
});

export default meta;

export const Default = meta.story({
  args: {
    canManage: true,
    onCreate: fn(),
  },
});

export const CreateAction = meta.story({
  name: "(Test) Opens automation gallery when user has write access",
  args: {
    canManage: true,
    onCreate: fn(),
  },
  play: async ({ args, canvas }) => {
    const button = canvas.getByRole("button", { name: "Create automation" });
    await expect(button).toBeVisible();
    await userEvent.click(button);
    await expect(args.onCreate).toHaveBeenCalledTimes(1);
  },
});

export const ReadOnly = meta.story({
  name: "(Test) Hides create button without write access",
  args: {
    canManage: false,
    onCreate: fn(),
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("button", { name: "Create automation" }),
    ).not.toBeInTheDocument();
  },
});
