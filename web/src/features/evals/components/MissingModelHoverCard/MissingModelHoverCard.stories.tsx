import { expect, userEvent, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { MissingModelHoverCard } from "./MissingModelHoverCard";

const meta = preview.meta({
  component: MissingModelHoverCard,
  args: { projectId: "example-project", children: () => null },
  render: (args) => (
    <MissingModelHoverCard {...args}>
      {({ getTriggerProps }) => (
        <button type="button" {...getTriggerProps()}>
          Why is this evaluator unavailable?
        </button>
      )}
    </MissingModelHoverCard>
  ),
});

export const KeyboardNavigation = meta.story({
  name: "(Test) Keyboard navigation",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.tab();
    await expect(
      canvas.getByRole("button", {
        name: "Why is this evaluator unavailable?",
      }),
    ).toHaveFocus();
    const link = await body.findByRole("link", {
      name: "Configure default model",
    });
    await userEvent.tab();
    await expect(link).toHaveFocus();
    await expect(link).toHaveAttribute(
      "href",
      "/project/example-project/evals/default-model",
    );
  },
});
