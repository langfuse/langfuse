import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { InAppAgentDisabledDialogView } from "./InAppAgentDisabledDialogView";
import { InAppAgentHomeComposerView } from "./InAppAgentHomeComposerView";

const meta = preview.meta({
  component: InAppAgentHomeComposerView,
  args: {
    request: "",
    onRequestChange: fn(),
    onAsk: fn(),
    onStarterPick: fn(),
  },
});

export const Default = meta.story({});

export const WithQuestion = meta.story({
  args: {
    request: "Why did latency spike on Tuesday?",
  },
});

// Home while the organization has AI features off: asking opens the enable
// dialog, and the question is asked once they are on.
export const AiFeaturesOff = meta.story({
  name: "AI features off",
  render: function Render(args) {
    const [request, setRequest] = useState("Why did latency spike on Tuesday?");

    return (
      <DialogController
        renderDialog={({ closeDialog }) => (
          <InAppAgentDisabledDialogView
            canEnable
            isEnabling={false}
            onEnable={() => {
              closeDialog();
              setRequest("");
            }}
          />
        )}
      >
        {({ openDialog }) => (
          <InAppAgentHomeComposerView
            {...args}
            request={request}
            onRequestChange={setRequest}
            onAsk={openDialog}
          />
        )}
      </DialogController>
    );
  },
});

export const TestStarterPreviewsItsPromptAndReportsThePick = meta.story({
  name: "(Test) A starter previews its prompt and reports the pick",
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const field = canvas.getByRole("textbox", {
      name: "Question for Langfuse",
    });
    const prompt =
      "Review the current filtered view for unusual latency, cost, or quality patterns, explain likely causes, and suggest what to investigate next.";

    await userEvent.click(canvas.getByRole("button", { name: "Observe" }));
    const starter = await body.findByRole("menuitem", {
      name: "Investigate unusual patterns",
    });

    await userEvent.hover(starter);
    await waitFor(() => expect(canvas.getByText(prompt)).toBeVisible());
    await expect(field).toHaveValue("");

    await userEvent.click(starter);
    await expect(args.onStarterPick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "investigate-unusual-patterns", prompt }),
      { context: "observability", position: 2 },
    );
  },
});
