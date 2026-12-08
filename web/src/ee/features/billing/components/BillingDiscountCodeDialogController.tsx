import { useState, type ReactNode } from "react";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Input } from "@/src/components/design-system/fields/Input/Input";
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
        <Dialog
          title="Add promotion code"
          noCapture
          closeLabel="Cancel"
          actions={[
            {
              label: processing ? "Applying…" : "Apply",
              disabled: processing || !code.trim(),
              loading: processing,
              onClick: async () => {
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
                  showSuccessToast({
                    operation: "billing_discount.apply",
                    title: "Promotion code applied",
                    description: "",
                  });
                  closeDialog();
                  await Promise.all([
                    utils.cloudBilling.getSubscriptionInfo.invalidate(),
                    utils.cloudBilling.getInvoices.invalidate(),
                  ]);
                } catch {
                  // Error toast handled in mutation.onError.
                }
              },
            },
          ]}
        >
          <Dialog.Body>
            <p>
              Enter a valid promotion code to apply it to your subscription.
            </p>
            <Input
              noCapture
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="LANGFUSE-COUPON"
              aria-label="Promotion code"
              disabled={processing}
            />
          </Dialog.Body>
        </Dialog>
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
