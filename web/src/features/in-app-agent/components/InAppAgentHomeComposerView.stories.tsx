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
    onStarterPicked: fn(),
    recentChats: [
      { id: "aconv_1", title: "Why did latency spike on Tuesday?" },
      { id: "aconv_2", title: "Cost by model over the past 7 days" },
      { id: "aconv_3", title: "Failing traces in the checkout agent" },
    ],
    isLoadingRecentChats: false,
    onOpenChat: fn(),
  },
});

export const Default = meta.story({});

export const WithQuestion = meta.story({
  args: {
    request: "Why did latency spike on Tuesday?",
  },
});

export const LoadingChats = meta.story({
  args: {
    recentChats: [],
    isLoadingRecentChats: true,
  },
});

export const NoChats = meta.story({
  args: {
    recentChats: [],
  },
});

// Home while the organization has AI features off: asking opens the enable
// dialog, and the question is asked once they are on.
export const AiFeaturesOff = meta.story({
  name: "AI features off",
  args: {
    recentChats: [],
  },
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

export const TestStarterPreviewsThenFillsItsPrompt = meta.story({
  name: "(Test) A starter previews its prompt, then fills the field",
  render: function Render(args) {
    const [request, setRequest] = useState("");

    return (
      <InAppAgentHomeComposerView
        {...args}
        request={request}
        onRequestChange={setRequest}
      />
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const field = canvas.getByRole("textbox", {
      name: "Question for Langfuse",
    });
    const prompt =
      "Explain how model costs changed. Break the change down by model and trace name, and flag the biggest drivers.";

    await userEvent.click(canvas.getByRole("button", { name: "Observe" }));
    const starter = await body.findByRole("menuitem", { name: "Cost changes" });

    await userEvent.hover(starter);
    await waitFor(() => expect(canvas.getByText(prompt)).toBeVisible());
    await expect(field).toHaveValue("");

    await userEvent.click(starter);
    await waitFor(() => expect(field).toHaveValue(prompt));
    await waitFor(() => expect(field).toHaveFocus());
    await expect(args.onStarterPicked).toHaveBeenCalledWith({
      starterId: "home-cost-changes",
      context: "observability",
      position: 3,
    });
  },
});
