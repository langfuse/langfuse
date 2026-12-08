import { useRef, useState, type ReactNode } from "react";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Input } from "@/src/components/ui/input";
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
  const [processing, setProcessing] = useState(false);
  const [opId, setOpId] = useState<string | null>(null);
  const closeDialogRef = useRef<(() => void) | null>(null);

  const utils = api.useUtils();

  const mutation = api.cloudBilling.applyPromotionCode.useMutation({
    onSuccess: async () => {
      showSuccessToast({
        operation: "billing_discount.apply",
        title: "Promotion code applied",
        description: "",
      });
      setProcessing(false);
      closeDialogRef.current?.();
      setCode("");
      setOpId(null);
      await Promise.all([
        utils.cloudBilling.getSubscriptionInfo.invalidate(),
        utils.cloudBilling.getInvoices.invalidate(),
      ]);
    },
    onError: (err) => {
      setProcessing(false);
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

  const resetForm = () => {
    setCode("");
    setProcessing(false);
    setOpId(null);
  };

  return (
    <DialogController<true>
      onBeforeClose={() => !processing}
      onDismiss={resetForm}
      renderDialog={({ closeDialog }) => {
        closeDialogRef.current = closeDialog;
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
                onClick: () => {
                  setProcessing(true);
                  let id = opId;
                  if (!id) {
                    id = nanoid();
                    setOpId(id);
                  }
                  mutation.mutate({ orgId, code: code.trim(), opId: id });
                },
              },
            ]}
          >
            <Dialog.Body>
              <div className="space-y-3 text-sm">
                <p>
                  Enter a valid promotion code to apply it to your subscription.
                </p>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="LANGFUSE-COUPON"
                  aria-label="Promotion code"
                  disabled={processing}
                />
              </div>
            </Dialog.Body>
          </Dialog>
        );
      }}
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
