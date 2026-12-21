import { type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationForm } from "./HaloAutomationForm";

const defaultArgs: ComponentProps<typeof HaloAutomationForm> = {
  mode: "create",
  initialValues: {
    name: "",
    triggers: ["0 9 * * *"],
    timeZone: "Europe/Berlin",
    instruction: "",
  },
  readOnly: false,
  error: undefined,
  isSaving: false,
  onSubmit: fn(),
  onCancel: fn(),
};

const meta = preview.meta({
  component: HaloAutomationForm,
  title: "Features/Halo Automations/HaloAutomationForm",
});

export default meta;

export const Create = meta.story({
  args: defaultArgs,
});

export const Edit = meta.story({
  args: {
    ...defaultArgs,
    mode: "edit",
    initialValues: {
      name: "Daily error digest",
      triggers: ["45 14 * * *", "0 9 * * 1", "0 */6 * * *"],
      timeZone: "Europe/Berlin",
      instruction: "Summarize error traces from the past 24 hours.",
    },
    onCancel: undefined,
  },
});

export const TriggerInputsAndSubmission = meta.story({
  name: "(Test) Edits 24h time, adds cron preset trigger, and submits",
  args: {
    ...defaultArgs,
    onSubmit: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.type(canvas.getByLabelText(/Name/), "Daily error digest");
    const timeInput = canvas.getByRole("combobox", {
      name: "Run time for trigger 1",
    });
    await userEvent.clear(timeInput);
    await userEvent.type(timeInput, "14:45");
    await userEvent.tab();

    await userEvent.click(canvas.getByRole("button", { name: "Add trigger" }));
    await waitFor(() =>
      expect(
        body.getByRole("menuitem", { name: "Cron schedule" }),
      ).toBeVisible(),
    );
    await userEvent.click(
      body.getByRole("menuitem", { name: "Cron schedule" }),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Choose cron preset" }),
    );
    await waitFor(() =>
      expect(body.getByRole("option", { name: /Every 6 hours/ })).toBeVisible(),
    );
    await userEvent.click(body.getByRole("option", { name: /Every 6 hours/ }));

    await userEvent.type(
      canvas.getByLabelText(/Instruction/),
      "Summarize yesterday's errors.",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Create automation" }),
    );

    await waitFor(() =>
      expect(args.onSubmit).toHaveBeenCalledWith({
        name: "Daily error digest",
        triggers: ["45 14 * * *", "0 */6 * * *"],
        timeZone: "Europe/Berlin",
        instruction: "Summarize yesterday's errors.",
      }),
    );
  },
});
