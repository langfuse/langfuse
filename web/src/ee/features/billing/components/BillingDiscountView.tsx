import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { BillingDiscountCodeDialogController } from "@/src/ee/features/billing/components/BillingDiscountCodeDialogController";
import { formatDiscount } from "@/src/ee/features/billing/utils/formatDiscount";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api } from "@/src/utils/api";

/** The discounts on an organization's Stripe subscription, each on one line, then the way to add a code. */
export const BillingDiscountView = ({
  orgId,
  hasStripeCustomer,
}: {
  orgId: string;
  hasStripeCustomer: boolean;
}) => {
  const hasBillingAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "langfuseCloudBilling:CRUD",
  });
  const { data } = api.cloudBilling.getSubscriptionInfo.useQuery(
    { orgId },
    { enabled: hasStripeCustomer && hasBillingAccess },
  );
  const discounts = (data?.discounts ?? []).map((discount) => ({
    id: discount.id,
    ...formatDiscount(discount),
  }));

  return (
    <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-0.5 text-sm">
      {discounts.map((discount) => (
        // A promotion code is the customer's own, kept out of session replay.
        <span key={discount.id} className="ph-no-capture">
          {discount.label}, {discount.text}
        </span>
      ))}
      <BillingDiscountCodeDialogController orgId={orgId}>
        {({ openDialog, processing }) => (
          <InlineButton
            text={
              discounts.length > 0 ? "Add another code" : "Add promotion code"
            }
            disabled={processing}
            onClick={openDialog}
          />
        )}
      </BillingDiscountCodeDialogController>
    </div>
  );
};
