import { Button } from "@/src/components/ui/button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { api } from "@/src/utils/api";
import { useEffect, useState } from "react";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

export const StripeCustomerPortalButton = ({
  orgId,
  title,
  variant,
}: {
  orgId: string | undefined;
  title: string;
  /** "inline-link" reads as a link inside a line of text, without a button's box. */
  variant: "secondary" | "default" | "inline-link";
}) => {
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Make sure loading is always false when the user enters the page, even when navigation back via browser back button
    const reset = () => setLoading(false);
    const onPageShow = () => setLoading(false); // fires on bfcache restore
    const onVisibility = () => {
      if (document.visibilityState === "visible") setLoading(false);
    };

    window.addEventListener("focus", reset);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("focus", reset);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const portalQuery = api.cloudBilling.getStripeCustomerPortalUrl.useQuery(
    { orgId: orgId as string },
    {
      enabled: false,
      refetchOnMount: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    },
  );

  const onClick = async () => {
    if (!orgId) return;
    try {
      setLoading(true);
      const { data, error } = await portalQuery.refetch();
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrown here and handled by the local catch + showToast below
      if (error) throw error;
      if (data) {
        // eslint-disable-next-line @repo/no-location-navigation -- Stripe Customer Portal is an external URL
        window.location.href = data;
      } else {
        showToast({
          type: "ERROR",
          title: "Could not open billing portal",
          analytics: {
            operation: "billing_portal.open",
            errorOrigin: "backend",
            errorCategory: "product_state",
          },
        });
      }
    } catch (error) {
      showToast({
        type: "ERROR",
        title: "Failed to open billing portal",
        analytics: classifyTrpcToastError(error, "billing_portal.open"),
      });
    } finally {
      // do not reset to avoid flickering when opening the portal
      // setLoading(false);
    }
  };

  if (variant === "inline-link") {
    return (
      <span className="inline-flex text-sm">
        <InlineButton
          text={loading ? "Opening…" : title}
          onClick={onClick}
          disabled={!orgId || loading}
        />
      </span>
    );
  }

  return (
    <Button
      variant={variant}
      onClick={onClick}
      disabled={!orgId || loading}
      title={title}
    >
      {loading ? "Opening…" : title}
    </Button>
  );
};
