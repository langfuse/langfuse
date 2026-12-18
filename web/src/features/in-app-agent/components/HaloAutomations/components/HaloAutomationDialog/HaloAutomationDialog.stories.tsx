import { type ComponentProps } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  HaloAutomationDialog,
  type HaloAutomationSlackState,
} from "./HaloAutomationDialog";

const connectedSlack: HaloAutomationSlackState = {
  status: "connected",
  channelSelector: {
    channelsData: {
      channels: [
        { id: "C001", name: "ops-alerts", isPrivate: false },
        { id: "C002", name: "daily-reports", isPrivate: false },
      ],
      hasPrivateChannelAccess: true,
    },
    isLoading: false,
    hasError: false,
    isRefreshing: false,
    onRefresh: fn(),
    disabled: false,
  },
  isTesting: false,
  onTestChannel: fn(async (channel: { id: string; name: string }) => ({
    status: "sent" as const,
    channel: { id: channel.id, name: channel.name },
  })),
};

const defaultArgs: ComponentProps<typeof HaloAutomationDialog> = {
  mode: "create",
  initialValues: {
    triggers: ["0 9 * * *"],
    timeZone: "Europe/Berlin",
    name: "",
    instruction: "",
    notificationDestination: null,
  },
  slack: connectedSlack,
  error: "",
  isSaving: false,
  onSubmit: fn(),
};

const meta = preview.meta({
  component: HaloAutomationDialog,

  render: (args) => (
    <DialogController renderDialog={() => <HaloAutomationDialog {...args} />}>
      {({ openDialog }) => (
        <Button text="Open automation dialog" onClick={openDialog} />
      )}
    </DialogController>
  ),
});

export default meta;

export const Create = meta.story({
  name: "(Test) Create",
  args: defaultArgs,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Open automation dialog",
      }),
    );
    const dialog = await within(canvasElement.ownerDocument.body).findByRole(
      "dialog",
      { name: "Create Halo automation" },
    );
    await expect(
      within(dialog).getByRole("button", { name: "Save" }),
    ).toBeDisabled();
  },
});

export const Edit = meta.story({
  name: "(Test) Edit",
  args: {
    ...defaultArgs,
    mode: "edit",
    initialValues: {
      triggers: ["30 9 * * 1,2,3,4,5", "45 17 * * 1,2,3,4,5"],
      timeZone: "Europe/Berlin",
      name: "Daily trace summary",
      instruction: "Summarize yesterday’s trace errors.",
      notificationDestination: null,
    },
  },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Open automation dialog",
      }),
    );
    const dialog = await within(canvasElement.ownerDocument.body).findByRole(
      "dialog",
      { name: "Edit automation" },
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(args.initialValues);
  },
});

export const WithSlackNotification = meta.story({
  name: "With Slack notification",
  args: {
    ...defaultArgs,
    mode: "edit",
    initialValues: {
      triggers: ["0 9 * * *"],
      timeZone: "Europe/Berlin",
      name: "Daily trace summary",
      instruction:
        "Summarize yesterday's trace errors and attach the error rate chart.",
      notificationDestination: {
        type: "SLACK",
        enabled: true,
        channelId: "C002",
        channelName: "daily-reports",
      },
    },
  },
});
