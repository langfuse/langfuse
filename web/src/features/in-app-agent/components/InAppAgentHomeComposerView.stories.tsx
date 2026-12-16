import {
  expect,
  fireEvent,
  fn,
  userEvent,
  waitFor,
  within,
} from "storybook/test";

import preview from "../../../../.storybook/preview";
import {
  IN_APP_AGENT_HOME_STARTER_GROUPS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS,
} from "@/src/features/in-app-agent/quickActions";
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

export const TestStarterPreviewsItsPromptAndReportsThePick = meta.story({
  name: "(Test) A starter previews its prompt and reports the pick",
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const field = canvas.getByRole("textbox", {
      name: "Question for Langfuse",
    });
    const [{ context, starters }] = IN_APP_AGENT_HOME_STARTER_GROUPS;
    const position = starters.length - 1;
    const starter = starters[position];

    await userEvent.click(
      canvas.getByRole("button", {
        name: IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS[context],
      }),
    );
    const menuItem = await body.findByRole("menuitem", {
      name: starter.label,
    });

    await userEvent.hover(menuItem);
    await waitFor(() => expect(canvas.getByText(starter.prompt)).toBeVisible());
    await expect(field).toHaveValue("");

    await userEvent.click(menuItem);
    await expect(args.onStarterPick).toHaveBeenCalledWith(starter, {
      context,
      position,
    });
  },
});

export const TestEnterAsksAndShiftEnterBreaksTheLine = meta.story({
  name: "(Test) Enter asks, Shift+Enter breaks the line",
  args: {
    request: "Why did latency spike on Tuesday?",
  },
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", {
      name: "Question for Langfuse",
    });

    await userEvent.click(field);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await expect(args.onRequestChange).toHaveBeenCalledWith(
      expect.stringContaining("\n"),
    );
    await expect(args.onAsk).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    await expect(args.onAsk).toHaveBeenCalledOnce();
  },
});

export const TestEnterThatConfirmsAnImeConversionDoesNotAsk = meta.story({
  name: "(Test) Enter that confirms an IME conversion does not ask",
  args: {
    request: "遅延の原因",
  },
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", {
      name: "Question for Langfuse",
    });

    // Safari's confirming Enter: keyCode 229 with isComposing already false.
    await fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    await expect(args.onAsk).not.toHaveBeenCalled();
  },
});
