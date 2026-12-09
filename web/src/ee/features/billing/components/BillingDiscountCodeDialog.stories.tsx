import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { BillingDiscountCodeDialog } from "./BillingDiscountCodeDialog";

const meta = preview.meta({
  component: BillingDiscountCodeDialog,
  args: {
    code: "",
    processing: false,
    onCodeChange: fn(),
    onApply: fn(),
  },
  render: (args) => (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <BillingDiscountCodeDialog {...args} />}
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

export const WithPrefilledCode = meta.story({
  args: {
    code: "LANGFUSE-COUPON",
  },
});

export const Processing = meta.story({
  args: {
    code: "LANGFUSE-COUPON",
    processing: true,
  },
});

export const ProcessingDisablesControls = meta.story({
  name: "(Test) Applying state disables promotion controls",
  args: {
    code: "LANGFUSE-COUPON",
    processing: true,
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(
      await body.findByRole("dialog", { name: "Add promotion code" }),
    );
    await expect(
      dialog.getByRole("button", { name: "Applying…" }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("textbox", { name: "Promotion code" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  },
});

export const Interactive = meta.story({
  render: (args) => {
    function Story() {
      const [code, setCode] = useState("");
      return (
        <DialogController<true>
          initialState={() => true}
          renderDialog={() => (
            <BillingDiscountCodeDialog
              {...args}
              code={code}
              onCodeChange={setCode}
            />
          )}
        >
          {({ openDialog }) => (
            <button type="button" onClick={() => openDialog(true)}>
              Open dialog
            </button>
          )}
        </DialogController>
      );
    }
    return <Story />;
  },
});

export const ApplyRequiresNonemptyCode = meta.story({
  name: "(Test) Apply is disabled without a code and runs once when enabled",
  args: {
    onApply: fn(),
  },
  render: (args) => {
    function Story() {
      const [code, setCode] = useState("");
      return (
        <DialogController<true>
          initialState={() => true}
          renderDialog={() => (
            <BillingDiscountCodeDialog
              {...args}
              code={code}
              onCodeChange={setCode}
              processing={false}
            />
          )}
        >
          {({ openDialog }) => (
            <button type="button" onClick={() => openDialog(true)}>
              Open dialog
            </button>
          )}
        </DialogController>
      );
    }
    return <Story />;
  },
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(
      await body.findByRole("dialog", { name: "Add promotion code" }),
    );
    const apply = dialog.getByRole("button", { name: "Apply" });
    await expect(apply).toBeDisabled();

    const input = dialog.getByRole("textbox", { name: "Promotion code" });
    await userEvent.clear(input);
    await userEvent.type(input, "   ");
    await expect(apply).toBeDisabled();

    await userEvent.clear(input);
    await userEvent.type(input, "SAVE10");
    await expect(apply).toBeEnabled();
    await userEvent.click(apply);
    await expect(args.onApply).toHaveBeenCalledTimes(1);
  },
});
