import { expect, fn, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { PlanChangeConfirmDialog } from "./PlanChangeConfirmDialog";

const meta = preview.meta({
  component: PlanChangeConfirmDialog,
  args: {
    change: "downgrade" as const,
    currentPlanName: "Pro",
    newPlanName: "Core",
    isProcessing: false,
    onConfirm: fn(),
  },
  render: (args) => (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <PlanChangeConfirmDialog {...args} />}
    >
      {({ openDialog }) => (
        <button type="button" onClick={() => openDialog(true)}>
          Open dialog
        </button>
      )}
    </DialogController>
  ),
});

export const Downgrade = meta.story({});

export const Upgrade = meta.story({
  args: { change: "upgrade", newPlanName: "Enterprise" },
});

export const LegacySwitch = meta.story({ args: { change: "switch-now" } });

export const Confirms = meta.story({
  name: "(Test) The confirm button runs the change once",
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(
      await body.findByRole("dialog", { name: /Pro → Core/ }),
    );
    await expect(args.onConfirm).not.toHaveBeenCalled();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(args.onConfirm).toHaveBeenCalledTimes(1);
  },
});
