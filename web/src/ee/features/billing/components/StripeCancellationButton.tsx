/* eslint-disable @repo/no-style-props, @repo/no-abstracted-overlay-trigger, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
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
import { useBillingInformation } from "./useBillingInformation";
import { api } from "@/src/utils/api";
import { useState } from "react";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { nanoid } from "nanoid";

export const StripeCancellationButton = ({
  orgId,
  variant,
  className,
}: {
  orgId: string;
  /** "quiet-link" is small grey text: for a cancel that should be findable, not inviting. */
  variant: "secondary" | "default" | "quiet-link";
  className?: string;
}) => {
  const { cancellation } = useBillingInformation();
  const [loading, setLoading] = useState(false);
  const [_opId, setOpId] = useState<string | null>(null);

  const cancelMutation = api.cloudBilling.cancelStripeSubscription.useMutation({
    onSuccess: () => {
      showSuccessToast({
        operation: "subscription.cancel",
        title: "Subscription will be cancelled at period end",
        description: "",
      });
      setLoading(false);
      setOpId(null);
      setTimeout(() => window.location.reload(), 500);
    },
    onError: (error) => {
      setLoading(false);
      setOpId(null);
      showToast({
        type: "ERROR",
        title: "Failed to cancel subscription",
        analytics: classifyTrpcToastError(error, "subscription.cancel"),
      });
    },
  });

  const reactivateMutation =
    api.cloudBilling.reactivateStripeSubscription.useMutation({
      onSuccess: () => {
        showSuccessToast({
          operation: "subscription.reactivate",
          title: "Subscription reactivated",
          description: "",
        });
        setLoading(false);
        setOpId(null);
        setTimeout(() => window.location.reload(), 500);
      },
      onError: (error) => {
        setLoading(false);
        setOpId(null);
        showToast({
          type: "ERROR",
          title: "Failed to reactivate subscription",
          analytics: classifyTrpcToastError(error, "subscription.reactivate"),
        });
      },
    });

  const onReactivate = async () => {
    try {
      setLoading(true);
      // idempotency key for mutation operations with the stripe api
      let opId = _opId;
      if (!opId) {
        opId = nanoid();
        setOpId(opId);
      }
      await reactivateMutation.mutateAsync({ orgId, opId });
    } catch (error) {
      showToast({
        type: "ERROR",
        title: "Failed to reactivate subscription",
        analytics: classifyTrpcToastError(error, "subscription.reactivate"),
      });
    }
  };

  const onCancel = async () => {
    try {
      setLoading(true);
      // idempotency key for mutation operations with the stripe api
      let opId = _opId;
      if (!opId) {
        opId = nanoid();
        setOpId(opId);
      }
      await cancelMutation.mutateAsync({ orgId, opId });
    } catch (error) {
      showToast({
        type: "ERROR",
        title: "Failed to cancel subscription",
        analytics: classifyTrpcToastError(error, "subscription.cancel"),
      });
    }
  };

  // Reactivate with confirm dialog
  if (cancellation?.isCancelled) {
    return (
      <Dialog>
        <DialogTrigger asChild>
          {variant === "quiet-link" ? (
            <DesignSystemButton
              variant="text"
              size="sm"
              text={loading ? "Working…" : "Reactivate Subscription"}
              disabled={loading}
            />
          ) : (
            <Button
              variant={variant}
              disabled={loading}
              title="Reactivate Subscription"
              className={className}
            >
              {loading ? "Working…" : "Reactivate Subscription"}
            </Button>
          )}
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-lg">
              Confirm Reactivation: Keep Your Subscription
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="text-sm">
            <p>
              Reactivating removes the scheduled cancellation. Your subscription
              will continue beyond the current billing period and renew until
              you cancel again.
            </p>
            <p>
              Your features and usage billing remain unchanged. By confirming,
              you agree to future renewals and charges.
            </p>
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Cancel</Button>
            </DialogClose>
            <Button variant="default" onClick={onReactivate} disabled={loading}>
              {loading ? "Reactivating…" : "Confirm Reactivation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  // Cancel with confirm dialog
  return (
    <Dialog>
      <DialogTrigger asChild>
        {variant === "quiet-link" ? (
          <DesignSystemButton
            variant="text"
            size="sm"
            text="Cancel Subscription"
            disabled={loading}
          />
        ) : (
          <Button
            variant={variant}
            disabled={loading}
            title="Cancel Subscription"
          >
            Cancel Subscription
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg">Confirm Cancellation</DialogTitle>
        </DialogHeader>
        <DialogBody className="text-sm">
          <p>
            Your subscription will not renew. You will retain access until the
            end of the current billing period
          </p>
          <p>
            Usage during the remainder of the period is still billed under your
            current plan. By confirming, you schedule the cancellation for
            period end. You can reactivate before that date if you change your
            mind.
          </p>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Keep Subscription</Button>
          </DialogClose>
          <Button variant="destructive" onClick={onCancel} disabled={loading}>
            {loading ? "Cancelling…" : "Confirm Cancellation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
