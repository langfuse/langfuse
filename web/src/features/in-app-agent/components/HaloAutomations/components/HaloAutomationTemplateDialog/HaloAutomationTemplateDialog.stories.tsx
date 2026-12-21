import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Button } from "@/src/components/design-system/Button/Button";
import { HaloAutomationTemplateDialog } from "./HaloAutomationTemplateDialog";

const meta = preview.meta({
  component: HaloAutomationTemplateDialog,
  title: "Features/Halo Automations/HaloAutomationTemplateDialog",
});

export default meta;

export const SelectTemplateOrScratch = meta.story({
  name: "(Test) Selects a template or starts from scratch",
  args: {
    onSelectTemplate: fn(),
    onCreateFromScratch: fn(),
  },
  render: (args) => (
    <DialogController
      renderDialog={() => <HaloAutomationTemplateDialog {...args} />}
    >
      {({ openDialog }) => (
        <Button
          text="Create automation"
          onClick={() => {
            openDialog();
          }}
        />
      )}
    </DialogController>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", { name: "Create automation" }),
    );
    await waitFor(() =>
      expect(
        body.getByRole("heading", { name: "Create Halo automation" }),
      ).toBeVisible(),
    );

    await userEvent.click(
      body.getByRole("button", { name: /Daily error digest/ }),
    );
    await expect(args.onSelectTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "daily-error-digest" }),
    );

    await userEvent.click(
      body.getByRole("button", { name: /Start from scratch/ }),
    );
    await expect(args.onCreateFromScratch).toHaveBeenCalledTimes(1);
  },
});
