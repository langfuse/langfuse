import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { InAppAgentAiFeaturesOffComposer } from "./InAppAgentAiFeaturesOffComposer";

const meta = preview.meta({
  component: InAppAgentAiFeaturesOffComposer,
});

export const CanEnable = meta.story({
  args: {
    label: "Describe the widget you want",
    submitLabel: "Add with Langfuse Halo",
    onOpenSettings: fn(),
  },
});

export const AskAdmin = meta.story({
  args: {
    label: "Describe the widget you want",
    submitLabel: "Add with Langfuse Halo",
  },
});

export const TestBlocksRequests = meta.story({
  name: "(Test) Blocks requests",
  args: {
    label: "Describe the widget you want",
    submitLabel: "Add with Langfuse Halo",
    onOpenSettings: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("textbox", { name: "Describe the widget you want" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: "Add with Langfuse Halo" }),
    ).toBeDisabled();

    await userEvent.click(
      canvas.getByRole("button", { name: "Enable in organization settings" }),
    );
    await expect(args.onOpenSettings).toHaveBeenCalledOnce();
  },
});
