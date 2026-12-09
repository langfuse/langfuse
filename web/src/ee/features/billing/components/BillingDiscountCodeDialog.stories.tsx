import { useState } from "react";
import { expect, fn, within } from "storybook/test";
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

export const AppliesCode = meta.story({
  name: "(Test) Apply runs once when a code is entered",
  args: {
    code: "LANGFUSE-COUPON",
    onApply: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(
      await body.findByRole("dialog", { name: "Add promotion code" }),
    );
    await expect(args.onApply).not.toHaveBeenCalled();
    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(args.onApply).toHaveBeenCalledTimes(1);
  },
});
