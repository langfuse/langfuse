import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../../../../../.storybook/preview";
import { JsonPathEditor } from "./JsonPathEditor";

const meta = preview.meta({ component: JsonPathEditor });

export const WithSuggestions = meta.story({
  args: {
    initialPath: "$.messages[*]",
    suggestions: [
      "$.messages[*].content",
      "$.messages[*].role",
      "$.metadata.model",
    ],
    onApply: fn(),
    onCancel: fn(),
  },
});

export const FullValue = meta.story({
  args: { initialPath: "$", suggestions: [], onApply: fn(), onCancel: fn() },
});

export const KeyboardActions = meta.story({
  name: "(Test) Enter activates the focused button",
  args: { initialPath: "$", suggestions: [], onApply: fn(), onCancel: fn() },
  play: async ({ canvas, args }) => {
    await userEvent.type(canvas.getByRole("combobox"), ".message");
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Apply JSONPath" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onApply).toHaveBeenCalledWith("$.message");

    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onCancel).toHaveBeenCalledTimes(1);
    await expect(args.onApply).toHaveBeenCalledTimes(1);
  },
});
