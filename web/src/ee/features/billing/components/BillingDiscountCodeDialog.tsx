import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Input } from "@/src/components/design-system/fields/Input/Input";

export type BillingDiscountCodeDialogProps = {
  code: string;
  onCodeChange: (code: string) => void;
  processing: boolean;
  onApply: () => void | Promise<void>;
};

/** Promotion code entry for an organization's Stripe subscription. */
export function BillingDiscountCodeDialog({
  code,
  onCodeChange,
  processing,
  onApply,
}: BillingDiscountCodeDialogProps) {
  return (
    <Dialog
      title="Add promotion code"
      noCapture
      closeLabel="Cancel"
      actions={[
        {
          label: processing ? "Applying…" : "Apply",
          disabled: processing || !code.trim(),
          loading: processing,
          onClick: onApply,
        },
      ]}
    >
      <Dialog.Body>
        <p>Enter a valid promotion code to apply it to your subscription.</p>
        <Input
          noCapture
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          placeholder="LANGFUSE-COUPON"
          aria-label="Promotion code"
          disabled={processing}
        />
      </Dialog.Body>
    </Dialog>
  );
}
