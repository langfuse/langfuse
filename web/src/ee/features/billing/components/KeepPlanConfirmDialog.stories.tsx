import { expect, fn, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { KeepPlanConfirmDialog } from "./KeepPlanConfirmDialog";

const meta = preview.meta({
  component: KeepPlanConfirmDialog,
  args: { isProcessing: false, onConfirm: fn() },
  render: (args) => (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <KeepPlanConfirmDialog {...args} />}
    >
      {({ openDialog }) => (
        <button type="button" onClick={() => openDialog(true)}>
          Open dialog
        </button>
      )}
    </DialogController>
  ),
});

export const Default = meta.story({});

export const Confirms = meta.story({
  name: "(Test) The confirm button runs the change once",
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(
      await body.findByRole("dialog", { name: /keeping current plan/ }),
    );
    await expect(args.onConfirm).not.toHaveBeenCalled();
    await dialog.getByRole("button", { name: "Confirm keep plan" }).click();
    await expect(args.onConfirm).toHaveBeenCalledTimes(1);
  },
});
