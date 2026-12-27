import { expect, fn, waitFor, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { PlanPickerDialog } from "./PlanPickerDialog";

const meta = preview.meta({
  component: PlanPickerDialog,
  parameters: { layout: "fullscreen" },
  args: {
    currentPlan: "cloud:pro" as const,
    linkedPlan: null,
    subscription: {
      hasSubscription: true,
      isLegacy: false,
      hasValidPaymentMethod: true,
      trialPlanName: null,
      periodEnd: "Dec 26",
      pending: null,
    },
    isProcessing: false,
    onClose: fn(),
    onCheckout: fn(),
    onChangePlan: fn(),
    onKeepPlan: fn(),
    onReactivate: fn(),
    onAfterPickPlan: fn(),
    onAfterOpenConfirm: fn(),
  },
  render: (args) => (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <PlanPickerDialog {...args} />}
    >
      {({ openDialog }) => (
        <button type="button" onClick={() => openDialog(true)}>
          Open picker
        </button>
      )}
    </DialogController>
  ),
});

export const ProOrganization = meta.story({});

export const PickThenConfirm = meta.story({
  name: "(Test) A pick is reported once, and the confirm changes to the picked plan",
  play: async ({ canvasElement, args, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const picker = within(
      await body.findByRole("dialog", { name: "Change plan" }),
    );

    // The picker opens on the next plan up without reporting a pick.
    await expect(
      picker.getByRole("radio", { name: /Pro \+ Teams Add-on/ }),
    ).toBeChecked();
    await expect(args.onAfterPickPlan).not.toHaveBeenCalled();

    await userEvent.click(picker.getByRole("radio", { name: /^Core/ }));
    await userEvent.click(picker.getByRole("radio", { name: /^Core/ }));
    await expect(args.onAfterPickPlan).toHaveBeenCalledTimes(1);
    await expect(args.onAfterPickPlan).toHaveBeenCalledWith(
      "cloud:core",
      "downgrade",
    );

    await userEvent.click(
      picker.getByRole("button", { name: "Downgrade to Core" }),
    );
    await expect(args.onAfterOpenConfirm).toHaveBeenCalledWith(
      "cloud:core",
      "downgrade",
    );
    const confirm = within(
      await body.findByRole("dialog", { name: /Pro → Core/ }),
    );
    // The confirm says what goes before the terms, as the cancel does; waited for, as the dialog fades in.
    await waitFor(() => expect(confirm.getByText("You lose")).toBeVisible());
    await waitFor(() =>
      expect(confirm.getByText("Data retention management")).toBeVisible(),
    );
    await userEvent.click(confirm.getByRole("button", { name: "Confirm" }));
    await expect(args.onChangePlan).toHaveBeenCalledWith("cloud:core");
  },
});

export const TrialOrganization = meta.story({
  name: "(Test) A trial names its own plan on the close button",
  args: {
    currentPlan: "cloud:hobby" as const,
    subscription: {
      hasSubscription: false,
      isLegacy: false,
      hasValidPaymentMethod: false,
      trialPlanName: "Enterprise Trial",
      periodEnd: null,
      pending: null,
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const picker = within(
      await body.findByRole("dialog", { name: "Change plan" }),
    );
    await expect(
      picker.getByRole("button", { name: "Keep Enterprise Trial" }),
    ).toBeVisible();
    await expect(
      picker.queryByRole("button", { name: "Keep Hobby" }),
    ).toBeNull();
  },
});
