// Langfuse Cloud only

import { Banner } from "@/src/components/design-system/Banner/Banner";
import {
  formatBillingDate,
  formatBillingDateTime,
} from "@/src/ee/features/billing/utils/formatBillingDate";

import type { UseBillingInformationResult } from "./useBillingInformation";

/**
 * What a move to ClickHouse billing means for the customer: while it is
 * scheduled, when it happens and that billing changes wait until then; once
 * it happened, when, and where earlier invoices are. Dates and times are in
 * UTC so both notices name the same day for every viewer.
 */
export const BillingMigrationNotice = ({
  migration,
  planLabel,
  onContactSupport,
}: {
  migration: NonNullable<UseBillingInformationResult["migration"]>;
  planLabel: string;
  onContactSupport: () => void;
}) => {
  const actions = [{ text: "Contact support", onClick: onContactSupport }];

  if (migration.status === "switched") {
    return (
      <div className="mt-6 mb-4">
        <Banner
          variant="neutral"
          title={`Your billing moved from Langfuse GmbH to ClickHouse, Inc. on ${formatBillingDate(migration.startDate, { timeZone: "UTC" })}`}
          actions={actions}
        >
          <div className="space-y-1">
            <p>
              Your plan, prices, projects and data did not change with the move.
              ClickHouse, Inc. bills your plan once per calendar month, and its
              invoices appear on this page.
            </p>
            <p>
              Invoices from Langfuse GmbH, including the final one from the
              move, no longer appear here. For past invoices, please contact
              support.
            </p>
          </div>
        </Banner>
      </div>
    );
  }

  return (
    <div className="mt-6 mb-4">
      <Banner
        variant="info"
        title={`Your billing moves from Langfuse GmbH to ClickHouse, Inc. on ${formatBillingDateTime(migration.startDate)}`}
        actions={actions}
      >
        <div className="space-y-1">
          <p>Your {planLabel} plan, prices, projects and data stay the same.</p>
          <p>
            At that time, Langfuse GmbH sends a final invoice for any usage
            above what your plan includes. After the move, ClickHouse, Inc.
            bills your plan once per calendar month.
          </p>
          <p>
            Until the move, plan changes, cancellations and payment or address
            updates are paused. If one of these can&apos;t wait, contact
            support.
          </p>
        </div>
      </Banner>
    </div>
  );
};
