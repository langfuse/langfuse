import { expect, fn, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ReactivateSubscriptionConfirmDialog } from "./ReactivateSubscriptionConfirmDialog";

const meta = preview.meta({
  component: ReactivateSubscriptionConfirmDialog,
  args: { isProcessing: false, onConfirm: fn() },
  render: (args) => (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <ReactivateSubscriptionConfirmDialog {...args} />}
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
      await body.findByRole("dialog", { name: /reactivation/ }),
    );
    await expect(args.onConfirm).not.toHaveBeenCalled();
    await dialog.getByRole("button", { name: "Confirm reactivation" }).click();
    await expect(args.onConfirm).toHaveBeenCalledTimes(1);
  },
});
