/* eslint-disable @repo/no-abstracted-overlay-trigger, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
// Langfuse Cloud only
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { nanoid } from "nanoid";

import { Button } from "@/src/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogBody,
} from "@/src/components/ui/dialog";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

// planLabels used inside StripeSwitchPlanButton
import {
  stripeProducts,
  isUpgrade,
} from "@/src/ee/features/billing/utils/stripeCatalogue";
import { ActionButton } from "@/src/components/ActionButton";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  useBillingInformation,
  useRefreshChbBillingState,
} from "@/src/ee/features/billing/components/useBillingInformation";
import { api } from "@/src/utils/api";
import {
  planDialogSourceFromQuery,
  withoutPlanDialogParams,
} from "@/src/ee/features/billing/utils/planDialogLink";
import { StripeCancellationButton } from "./StripeCancellationButton";
import { StripeSwitchPlanButton } from "./StripeSwitchPlanButton";
import { StripeKeepPlanButton } from "./StripeKeepPlanButton";

export const BillingSwitchPlanDialog = ({
  disabled = false,
  label = "Change plan",
  variant = "default",
}: {
  disabled?: boolean;
  /** The trigger's text; the dialog is the same either way. */
  label?: string;
  variant?: "default" | "secondary" | "ghost";
}) => {
  const [processingPlanId, setProcessingPlanId] = useState<string | null>(null);
  const [_opId, setOpId] = useState<string | null>(null);

  const router = useRouter();
  const {
    organization,
    cancellation,
    scheduledPlanSwitch,
    isLegacySubscription,
    hasValidPaymentMethod,
    currentProductId,
    isLoading,
  } = useBillingInformation();
  const capture = usePostHogClientCapture();
  const refreshChbBillingState = useRefreshChbBillingState(organization?.id);

  // A link can ask for the dialog (?plans=open). It opens once billing has loaded, so the card
  // around this trigger has settled. The link is used up at open: its parameters leave the
  // address then, so a reload or a later close cannot open the dialog again.
  const [isOpen, setIsOpen] = useState(false);
  const linkSource =
    router.isReady && !isLoading && !disabled
      ? planDialogSourceFromQuery(router.query)
      : null;
  const plan = organization?.plan ?? null;
  const openedForLink = useRef<string | null>(null);
  useEffect(() => {
    if (linkSource === null) {
      openedForLink.current = null;
      return;
    }
    if (openedForLink.current === linkSource) return;
    openedForLink.current = linkSource;
    setIsOpen(true);
    capture("project_settings:pricing_dialog_opened", {
      source: linkSource,
      plan,
    });
    router.replace(
      {
        pathname: router.pathname,
        query: withoutPlanDialogParams(router.query),
        hash: window.location.hash,
      },
      undefined,
      { shallow: true },
    );
  }, [linkSource, plan, capture, router]);

  const onOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (!open) return;
    capture("project_settings:pricing_dialog_opened", {
      source: "billing_page",
      plan,
    });
  };

  const mutCreateCheckoutSession =
    api.cloudBilling.createStripeCheckoutSession.useMutation({
      onSuccess: (url) => {
        router.push(url);
        setProcessingPlanId(null);
        setOpId(null);
      },
      onError: (error) => {
        setProcessingPlanId(null);
        setOpId(null);
        if (error.data?.code === "CONFLICT") {
          // Checkout was offered from a stale session: the plan is already
          // attached, or a concurrent checkout claimed the org. Re-read the
          // billing state so the dialog shows what the org can do now.
          refreshChbBillingState();
          showToast({
            type: "INFO",
            title: error.message,
            analytics: { operation: "billing_checkout.start" },
          });
          return;
        }
        showToast({
          type: "ERROR",
          title: "Failed to start checkout session",
          analytics: classifyTrpcToastError(error, "billing_checkout.start"),
        });
      },
    });

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button disabled={disabled} variant={variant}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <div className="flex flex-row items-center justify-between">
            <DialogTitle>Plans</DialogTitle>
            <ActionButton
              variant="secondary"
              href="https://langfuse.com/pricing"
            >
              Comparison of plans
            </ActionButton>
          </div>
        </DialogHeader>
        <DialogBody>
          <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
            {stripeProducts
              .filter((product) => Boolean(product.checkout))
              .map((product) => {
                const isThisUpgrade = currentProductId
                  ? isUpgrade(currentProductId, product.stripeProductId)
                  : true;
                const isCurrentPlan =
                  currentProductId === product.stripeProductId;

                return (
                  <div
                    key={product.stripeProductId}
                    className="bg-card relative flex flex-col rounded-xl border p-4 shadow-xs transition-all hover:shadow-md"
                  >
                    <div className="mb-4">
                      {/* Labels above plan title */}
                      <div className="mb-1 h-5 text-xs font-bold text-blue-700">
                        {isCurrentPlan && <span>Current Plan</span>}
                        {scheduledPlanSwitch &&
                          scheduledPlanSwitch.newPlanId ===
                            product.stripeProductId && (
                            <span className="ml-1">Starts next period</span>
                          )}
                        {scheduledPlanSwitch &&
                          currentProductId === product.stripeProductId && (
                            <span className="ml-1">(Until next period)</span>
                          )}
                        {!scheduledPlanSwitch &&
                          cancellation?.isCancelled &&
                          currentProductId === product.stripeProductId && (
                            <span className="ml-1">(Until next period)</span>
                          )}
                      </div>
                      <h3 className="text-2xl font-bold">
                        {product.checkout?.title}
                      </h3>
                      <div className="mt-4 space-y-1">
                        <div className="text-primary text-2xl font-bold">
                          {product.checkout?.price}
                        </div>
                        <div className="text-muted-foreground text-sm">
                          + {product.checkout?.usagePrice},{" "}
                          <a
                            href="https://langfuse.com/pricing#pricing-calculator"
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                          >
                            usage calculator ↗
                          </a>
                        </div>
                      </div>
                    </div>
                    <div className="text-muted-foreground mb-4 text-sm">
                      {product.checkout?.description}
                    </div>
                    <div className="space-y-2">
                      <div className="text-sm font-bold">Main features:</div>
                      <ul className="text-muted-foreground list-inside list-disc space-y-1 text-sm">
                        {product.checkout?.mainFeatures.map(
                          (feature, index) => (
                            <li key={index}>{feature}</li>
                          ),
                        )}
                      </ul>
                      {product.checkout?.addOn ? (
                        <>
                          <div className="text-sm font-bold">
                            + {product.checkout.addOn.name}
                          </div>
                          <ul className="text-muted-foreground list-inside list-disc space-y-1 text-sm">
                            {product.checkout.addOn.mainFeatures.map(
                              (feature) => (
                                <li key={feature}>{feature}</li>
                              ),
                            )}
                          </ul>
                        </>
                      ) : null}
                    </div>
                    <p className="text-muted-foreground mt-auto pt-4 text-xs">
                      *price per 100k drops with increasing usage
                    </p>
                    <Link
                      href="https://langfuse.com/pricing"
                      target="_blank"
                      className="text-muted-foreground hover:text-foreground block py-4 text-sm"
                    >
                      Learn more about this plan →
                    </Link>
                    {/* The default behavior the user is on a paid plan.*/}
                    {currentProductId ? (
                      // Change plan view
                      <div className="mt-2 space-y-2">
                        {isCurrentPlan && (
                          <>
                            {/* Reactivate button when cancellation is scheduled on current plan */}
                            {cancellation?.isCancelled && organization?.id && (
                              <StripeCancellationButton
                                orgId={organization.id}
                                variant="default"
                                className="w-full"
                              />
                            )}
                            {!cancellation?.isCancelled &&
                              scheduledPlanSwitch &&
                              organization?.id && (
                                <StripeKeepPlanButton
                                  orgId={organization.id}
                                  stripeProductId={product.stripeProductId}
                                  onProcessing={setProcessingPlanId}
                                  processing={
                                    processingPlanId === product.stripeProductId
                                  }
                                />
                              )}
                            {!cancellation?.isCancelled &&
                              !scheduledPlanSwitch && (
                                <Button className="w-full" disabled>
                                  {!hasValidPaymentMethod
                                    ? "Payment method required"
                                    : "Current plan"}
                                </Button>
                              )}
                          </>
                        )}
                        {/* A downgrade is scheduled and this is the new plan */}
                        {!isCurrentPlan &&
                          scheduledPlanSwitch &&
                          scheduledPlanSwitch.newPlanId ===
                            product.stripeProductId && (
                            <Button className="w-full" disabled>
                              Scheduled
                            </Button>
                          )}

                        {/* A downgrade is scheduled and this is not the new plan and not the current plan*/}
                        {!isCurrentPlan &&
                          scheduledPlanSwitch &&
                          scheduledPlanSwitch.newPlanId !==
                            product.stripeProductId &&
                          (hasValidPaymentMethod ? (
                            organization?.id && (
                              <StripeSwitchPlanButton
                                orgId={organization.id}
                                currentPlan={organization?.plan}
                                newPlanTitle={product.checkout?.title}
                                isLegacySubscription={isLegacySubscription}
                                isUpgrade={isThisUpgrade}
                                stripeProductId={product.stripeProductId}
                                onProcessing={setProcessingPlanId}
                                processing={
                                  processingPlanId === product.stripeProductId
                                }
                              />
                            )
                          ) : (
                            <Button className="w-full" disabled>
                              Payment method required
                            </Button>
                          ))}

                        {/* The default behavior when it is not the current plan and no schedule exists*/}
                        {!isCurrentPlan &&
                          !scheduledPlanSwitch &&
                          (hasValidPaymentMethod ? (
                            organization?.id && (
                              <StripeSwitchPlanButton
                                orgId={organization.id}
                                currentPlan={organization?.plan}
                                newPlanTitle={product.checkout?.title}
                                isLegacySubscription={isLegacySubscription}
                                isUpgrade={isThisUpgrade}
                                stripeProductId={product.stripeProductId}
                                onProcessing={setProcessingPlanId}
                                processing={
                                  processingPlanId === product.stripeProductId
                                }
                              />
                            )
                          ) : (
                            <Button className="w-full" disabled>
                              Payment method required
                            </Button>
                          ))}
                      </div>
                    ) : (
                      // The default behavior when the user is not on a paid plan.
                      <div className="mt-2 flex gap-1">
                        <div className="grid w-full">
                          <ActionButton
                            onClick={() => {
                              if (organization) {
                                setProcessingPlanId(product.stripeProductId);

                                // idempotency key for mutation operations with the stripe api
                                let opId = _opId;
                                if (!opId) {
                                  opId = nanoid();
                                  setOpId(opId);
                                }

                                mutCreateCheckoutSession.mutate({
                                  orgId: organization.id,
                                  stripeProductId: product.stripeProductId,
                                  opId: opId,
                                });
                              }
                            }}
                            disabled={
                              currentProductId === product.stripeProductId
                            }
                            loading={
                              processingPlanId === product.stripeProductId
                            }
                          >
                            {product.checkout?.cta ? "Select" : "Select plan"}
                          </ActionButton>
                        </div>
                        {/* Optional checkout CTA button for non-paid plan users */}
                        {product.checkout?.cta && (
                          <div className="grid w-full">
                            <ActionButton
                              variant="secondary"
                              href={product.checkout.cta.href}
                            >
                              {product.checkout.cta.label}
                            </ActionButton>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
};
