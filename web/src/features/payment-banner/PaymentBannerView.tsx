import { type Ref } from "react";
import { AlertCircle, CreditCard } from "@langfuse/icons";
import Link from "next/link";
import { cva, type VariantProps } from "class-variance-authority";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/utils/tailwind";

const paymentBannerVariants = cva(
  "flex w-full flex-col gap-1 px-4 py-1.5 sm:flex-row sm:items-center sm:gap-3 sm:py-1",
  {
    variants: {
      severity: {
        info: "bg-foreground text-background",
        warning:
          "bg-amber-500 text-amber-950 dark:bg-amber-600 dark:text-amber-50",
        critical: "bg-destructive text-destructive-foreground",
      },
    },
    defaultVariants: {
      severity: "info",
    },
  },
);

export type PaymentBannerViewProps = VariantProps<
  typeof paymentBannerVariants
> & {
  /** Organization the failing subscription belongs to. */
  organizationName: string;
  /**
   * Billing settings page for that organization. Omit it for members who cannot
   * manage billing: the banner then asks them to contact an organization owner
   * and shows no action.
   */
  billingSettingsHref?: string;
  ref?: Ref<HTMLDivElement>;
};

/**
 * Full-width strip warning that a subscription payment could not be collected.
 * Icon, then the message as one paragraph flow with the title as a bold inline
 * span, then the action — so narrow widths reflow the whole sentence instead of
 * squeezing a title column. Below `sm` the action drops to its own row so the
 * message keeps the full width instead of wrapping beside it. Without a billing
 * link (members who cannot manage billing) there is no action.
 */
export function PaymentBannerView({
  organizationName,
  billingSettingsHref,
  severity,
  ref,
}: PaymentBannerViewProps) {
  return (
    <div
      ref={ref}
      className={cn(paymentBannerVariants({ severity }))}
      role="alert"
      aria-live="polite"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        {/* mt-0.5 optically centers the 16px icon on the first 20px text line */}
        <AlertCircle size="base" __rawClassName="mt-0.5 sm:mt-0" />
        <p className="min-w-0 text-sm wrap-break-word">
          <span className="font-bold">Billing Issue:</span>{" "}
          {`We have problems collecting subscription payment for your organization '${organizationName}'. `}
          {billingSettingsHref
            ? "Please update your payment information to continue using Langfuse."
            : "Please ask an organization owner to update the payment information to continue using Langfuse."}
        </p>
      </div>
      {billingSettingsHref && (
        <Button
          size="sm"
          variant="ghost"
          asChild
          className="shrink-0 self-end sm:self-auto"
        >
          <Link href={billingSettingsHref}>
            <CreditCard size="base" color="default" __rawClassName="mr-2" />
            Update Payment
          </Link>
        </Button>
      )}
    </div>
  );
}
