/* eslint-disable @repo/no-abstracted-overlay-trigger, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useState } from "react";
import { Button } from "@/src/components/ui/button";
import { Button as DesignSystemButton } from "@/src/components/design-system/Button/Button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/src/components/ui/dialog";
import { Input } from "@/src/components/ui/input";
import { api } from "@/src/utils/api";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { nanoid } from "nanoid";

export const BillingDiscountCodeButton = ({
  orgId,
  label = "Add promotion code",
}: {
  orgId: string;
  /** The trigger's text; the dialog is the same either way. */
  label?: string;
}) => {
  const [code, setCode] = useState("");
  const [open, setOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [opId, setOpId] = useState<string | null>(null);

  const utils = api.useUtils();

  const mutation = api.cloudBilling.applyPromotionCode.useMutation({
    onSuccess: async () => {
      showSuccessToast({
        operation: "billing_discount.apply",
        title: "Promotion code applied",
        description: "",
      });
      setProcessing(false);
      setOpen(false);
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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <DesignSystemButton variant="text" text={label} />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg">Add promotion code</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3 text-sm">
          <p>Enter a valid promotion code to apply it to your subscription.</p>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="LANGFUSE-COUPON"
            aria-label="Promotion code"
            disabled={processing}
          />
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary" disabled={processing}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            variant="default"
            disabled={processing || !code.trim()}
            onClick={() => {
              setProcessing(true);
              let id = opId;
              if (!id) {
                id = nanoid();
                setOpId(id);
              }
              mutation.mutate({ orgId, code: code.trim(), opId: id });
            }}
          >
            {processing ? "Applying…" : "Apply"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
