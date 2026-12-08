import { Button } from "@/src/components/design-system/Button/Button";
import { BillingDiscountCodeDialogController } from "@/src/ee/features/billing/components/BillingDiscountCodeDialogController";

export const BillingDiscountCodeButton = ({
  orgId,
  label = "Add promotion code",
}: {
  orgId: string;
  /** The trigger's text; the dialog is the same either way. */
  label?: string;
}) => {
  return (
    <BillingDiscountCodeDialogController orgId={orgId}>
      {({ openDialog, processing }) => (
        <Button
          type="button"
          variant="text"
          text={label}
          disabled={processing}
          onClick={openDialog}
        />
      )}
    </BillingDiscountCodeDialogController>
  );
};
