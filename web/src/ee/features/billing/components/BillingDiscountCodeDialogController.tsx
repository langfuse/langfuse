import { useState, type ReactNode } from "react";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { BillingDiscountCodeDialog } from "@/src/ee/features/billing/components/BillingDiscountCodeDialog";
import { api } from "@/src/utils/api";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { nanoid } from "nanoid";

export function BillingDiscountCodeDialogController({
  orgId,
  children,
}: {
  orgId: string;
  children: (control: {
    openDialog: () => void;
    processing: boolean;
  }) => ReactNode;
}) {
  const [code, setCode] = useState("");
  const [opId, setOpId] = useState<string | null>(null);

  const utils = api.useUtils();

  const mutation = api.cloudBilling.applyPromotionCode.useMutation({
    onError: (err) => {
      const analytics = classifyTrpcToastError(err, "billing_discount.apply");
      showToast({
        type: "ERROR",
        title: err.message || "Failed to apply promotion code",
        analytics:
          analytics.trpcCode === "BAD_REQUEST"
            ? {
                ...analytics,
                errorOrigin: "backend",
                errorCategory: "user_input",
              }
            : analytics,
      });
    },
  });

  const processing = mutation.isPending;

  const resetForm = () => {
    setCode("");
    setOpId(null);
  };

  return (
    <DialogController<true>
      onBeforeClose={() => !processing}
      onDismiss={resetForm}
      renderDialog={({ closeDialog }) => (
        <BillingDiscountCodeDialog
          code={code}
          onCodeChange={setCode}
          processing={processing}
          onApply={async () => {
            let id = opId;
            if (!id) {
              id = nanoid();
              setOpId(id);
            }
            try {
              await mutation.mutateAsync({
                orgId,
                code: code.trim(),
                opId: id,
              });
              // oxlint-disable-next-line typescript/no-deprecated -- Promotion code applied as the dialog closes.
              showSuccessToast({
                operation: "billing_discount.apply",
                title: "Promotion code applied",
                description: "",
              });
              resetForm();
              closeDialog();
              await Promise.all([
                utils.cloudBilling.getSubscriptionInfo.invalidate(),
                utils.cloudBilling.getInvoices.invalidate(),
              ]);
            } catch {
              // Error toast handled in mutation.onError.
            }
          }}
        />
      )}
    >
      {({ openDialog }) =>
        children({
          openDialog: () => openDialog(true),
          processing,
        })
      }
    </DialogController>
  );
}
