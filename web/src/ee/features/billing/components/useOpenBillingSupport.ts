import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useSupportDrawer } from "@/src/features/support-chat/SupportDrawerProvider";
import { useV4MigrationPanel } from "@/src/features/v4-migration/V4MigrationPanelProvider";

import type { UseBillingInformationResult } from "./useBillingInformation";

type BillingSupportSource =
  | "footer_link"
  | "manual_plan_button"
  | "migration_notice";

/** Opens the support drawer from the billing page and records where from. */
export function useOpenBillingSupport({
  organization,
  billingProvider,
}: Pick<UseBillingInformationResult, "organization" | "billingProvider">) {
  const { setOpen: setSupportOpen } = useSupportDrawer();
  const { setOpen: setMigrationPanelOpen } = useV4MigrationPanel();
  const capture = usePostHogClientCapture();

  return (source: BillingSupportSource) => {
    setMigrationPanelOpen(false);
    setSupportOpen(true);
    capture("billing_page:contact_support_clicked", {
      plan: organization?.plan ?? null,
      billingProvider,
      source,
    });
  };
}
