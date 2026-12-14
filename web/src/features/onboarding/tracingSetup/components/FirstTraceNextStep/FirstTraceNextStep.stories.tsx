import { expect, fn, within } from "storybook/test";

import preview from "@/.storybook/preview";
import { FirstTraceNextStep } from "./FirstTraceNextStep";

const meta = preview.meta({
  component: FirstTraceNextStep,
  args: {
    onTrackQuality: fn(),
    onDismiss: fn(),
    onAfterLearnMoreClick: fn(),
  },
});

export const Shown = meta.story({});

export const TestHoverCardOnFocus = meta.story({
  name: "(Test) The hover card explains it and links to what to check on keyboard focus",
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Track your AI's quality" }),
    ).toHaveFocus();
    const body = within(canvasElement.ownerDocument.body);
    const card = await body.findByRole("dialog");
    await expect(card).toHaveTextContent(
      "Pick what good looks like. Each trace gets a quality score.",
    );
    const link = within(card).getByRole("link", {
      name: "Learn what to check",
    });
    await expect(link).toHaveAttribute(
      "href",
      "https://langfuse.com/academy/evaluate/choosing-what-to-evaluate",
    );
    await expect(link).toHaveAttribute("target", "_blank");
  },
});

export const TestCloseStaysOutOfThePill = meta.story({
  name: "(Test) The × closes it without opening the next step",
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Close next step" }),
    );
    await expect(args.onDismiss).toHaveBeenCalledOnce();
    await expect(args.onTrackQuality).not.toHaveBeenCalled();
  },
});
