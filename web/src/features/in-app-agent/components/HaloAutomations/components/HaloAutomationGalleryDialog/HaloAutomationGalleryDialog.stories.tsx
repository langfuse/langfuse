import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationGalleryDialog } from "./HaloAutomationGalleryDialog";

const meta = preview.meta({
  component: HaloAutomationGalleryDialog,
});

export default meta;

export const Default = meta.story({
  args: {
    onCreateFromScratch: fn(),
    onSelectTemplate: fn(),
  },
  render: (args) => (
    <DialogController
      initialState={() => true}
      renderDialog={() => <HaloAutomationGalleryDialog {...args} />}
    >
      {({ openDialog }) => (
        <Button
          text="Create automation"
          onClick={() => {
            openDialog(true);
          }}
        />
      )}
    </DialogController>
  ),
});

export const PicksTemplateOrBlank = meta.story({
  name: "(Test) Selects blank automation or starter template",
  args: {
    onCreateFromScratch: fn(),
    onSelectTemplate: fn(),
  },
  render: (args) => (
    <DialogController
      initialState={() => true}
      renderDialog={() => <HaloAutomationGalleryDialog {...args} />}
    >
      {({ openDialog }) => (
        <Button
          text="Create automation"
          onClick={() => {
            openDialog(true);
          }}
        />
      )}
    </DialogController>
  ),
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() =>
      expect(
        body.getByRole("button", { name: /Blank automation/i }),
      ).toBeVisible(),
    );

    await userEvent.click(
      body.getByRole("button", { name: /Blank automation/i }),
    );
    await expect(args.onCreateFromScratch).toHaveBeenCalledTimes(1);

    await userEvent.click(
      body.getByRole("button", { name: /Daily error digest/i }),
    );
    await expect(args.onSelectTemplate).toHaveBeenCalledWith(
      "daily-error-digest",
    );
  },
});
