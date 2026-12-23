import { useState } from "react";
import {
  expect,
  fireEvent,
  fn,
  userEvent,
  waitFor,
  within,
} from "storybook/test";

import { LayoutDashboard } from "@langfuse/icons";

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
    onFieldGrowthChange: fn(),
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
    const field = canvas.getByRole("combobox", {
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

export const TestFieldGrowsToACapAndShrinksAfterAsking = meta.story({
  name: "(Test) The field grows to a cap and shrinks after asking",
  render: (args) => {
    const [request, setRequest] = useState(args.request);

    return (
      <InAppAgentHomeComposerView
        {...args}
        request={request}
        onRequestChange={(next) => {
          setRequest(next);
          args.onRequestChange(next);
        }}
        onAsk={() => {
          args.onAsk();
          setRequest("");
        }}
      />
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("combobox", {
      name: "Question for Langfuse",
    });
    const restingHeight = field.clientHeight;
    const line = "Compare latency per model.\n";

    await userEvent.click(field);
    await userEvent.paste(line.repeat(4));
    await expect(field.clientHeight).toBeGreaterThan(restingHeight);
    await expect(field.scrollHeight).toBeLessThanOrEqual(field.clientHeight);
    await waitFor(() =>
      expect(args.onFieldGrowthChange).toHaveBeenLastCalledWith(
        field.clientHeight - restingHeight,
      ),
    );

    await userEvent.paste(line.repeat(20));
    await expect(field.clientHeight).toBe(
      parseFloat(getComputedStyle(field).maxHeight),
    );
    await expect(field.scrollHeight).toBeGreaterThan(field.clientHeight);

    await userEvent.keyboard("{Enter}");
    await expect(args.onAsk).toHaveBeenCalledOnce();
    await waitFor(() => expect(field.clientHeight).toBe(restingHeight));
    await waitFor(() =>
      expect(args.onFieldGrowthChange).toHaveBeenLastCalledWith(0),
    );
  },
});

export const TestEnterAsksAndShiftEnterBreaksTheLine = meta.story({
  name: "(Test) Enter asks, Shift+Enter breaks the line",
  args: {
    request: "Why did latency spike on Tuesday?",
  },
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole("combobox", {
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
    const field = within(canvasElement).getByRole("combobox", {
      name: "Question for Langfuse",
    });

    // Safari's confirming Enter: keyCode 229 with isComposing already false.
    await fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    await expect(args.onAsk).not.toHaveBeenCalled();
  },
});

export const TestArrowDownThenEnterOpensAResult = meta.story({
  name: "(Test) Arrow down then Enter opens a result",
  args: {
    request: "cost",
    onResultOpen: fn(),
    results: [
      {
        heading: "Dashboards",
        icon: LayoutDashboard,
        items: [
          { id: "1", name: "Cost overview", url: "/project/p/dashboards/1" },
          { id: "2", name: "Cost by model", url: "/project/p/dashboards/2" },
        ],
      },
    ],
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("combobox", {
      name: "Question for Langfuse",
    });

    await userEvent.click(field);
    await expect(canvas.getAllByRole("option")).toHaveLength(3);

    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await expect(args.onResultOpen).toHaveBeenCalledWith(
      "/project/p/dashboards/2",
    );
    await expect(args.onAsk).not.toHaveBeenCalled();
  },
});

export const TestNoMatchLeavesTheStartersInReach = meta.story({
  name: "(Test) No match leaves the starters in reach",
  args: {
    request: "Why did latency spike on Tuesday?",
    results: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("combobox", { name: "Question for Langfuse" }),
    );
    await expect(canvas.queryByRole("listbox")).not.toBeInTheDocument();
  },
});
