import { type ComponentProps } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { HaloAutomationDialog } from "./HaloAutomationDialog";

const defaultArgs: ComponentProps<typeof HaloAutomationDialog> = {
  mode: "create",
  availableApprovedTools: [
    "createScore",
    "upsertDatasetItem",
    "createComment",
    "saveDashboardWidget",
  ],
  initialValues: {
    triggers: ["0 9 * * *"],
    timeZone: "Europe/Berlin",
    name: "",
    instruction: "",
    approvedTools: [],
  },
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
      approvedTools: ["createScore"],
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
    await userEvent.click(within(dialog).getByText("Pre-approved write tools"));
    await userEvent.click(
      within(dialog).getByRole("checkbox", { name: /Upsert dataset item/i }),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await expect(args.onSubmit).toHaveBeenCalledWith({
      ...args.initialValues,
      approvedTools: ["createScore", "upsertDatasetItem"],
    });
  },
});
