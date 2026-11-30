import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";

import { EmojiPicker } from "./EmojiPicker";

function clipRootOf(node: Element | null) {
  let current = node?.parentElement ?? null;
  while (current) {
    const overflow = getComputedStyle(current).overflow;
    if (overflow === "hidden" || overflow === "clip") return current;
    current = current.parentElement;
  }
  return null;
}

const meta = preview.meta({
  component: EmojiPicker,
});

export default meta;

export const Default = meta.story({
  args: {
    onSelect: fn(),
  },
});

export const TestFitsEveryColumn = meta.story({
  name: "(Test) Fits every column",
  args: {
    onSelect: fn(),
  },
  play: async ({ canvasElement }) => {
    const buttons = canvasElement.querySelectorAll("button[data-emoji]");
    const picker = clipRootOf(buttons.item(0));
    if (!picker) {
      throw new Error("Emoji picker did not render");
    }

    const visibleRight = picker.getBoundingClientRect().right;
    await expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(
        visibleRight + 1,
      );
    }
  },
});

export const TestSelectsSearchResult = meta.story({
  name: "(Test) Selects a search result",
  args: {
    onSelect: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const search = canvas.getByPlaceholderText("Search emoji...");
    await userEvent.type(search, "grin");

    const result = await canvas.findByRole("button", { name: "😀" });
    await userEvent.click(result);
    await expect(args.onSelect).toHaveBeenCalledWith("😀");
  },
});
