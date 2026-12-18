import { expect, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { InAppAgentAiFeaturesOffComposer } from "./InAppAgentAiFeaturesOffComposer";

const meta = preview.meta({
  component: InAppAgentAiFeaturesOffComposer,
});

export const Default = meta.story({
  args: {
    label: "Describe the widget you want",
    submitLabel: "Add with Langfuse Halo",
    organizationId: "org-1",
    entryPoint: "dashboard_widget",
  },
});

export const TestBlocksRequests = meta.story({
  name: "(Test) Blocks requests",
  args: Default.input.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("textbox", { name: "Describe the widget you want" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: "Add with Langfuse Halo" }),
    ).toBeDisabled();
    await expect(
      canvas.queryByText("AI features are disabled for this organization."),
    ).not.toBeInTheDocument();

    const body = within(canvasElement.ownerDocument.body);
    await userEvent.hover(
      canvas.getByRole("group", { name: "Describe the widget you want" }),
    );
    await waitFor(
      () =>
        expect(
          body.getByRole("button", { name: "Enable AI features" }),
        ).toBeVisible(),
      { timeout: 2000 },
    );
  },
});
