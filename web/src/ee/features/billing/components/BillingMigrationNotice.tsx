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
 * it happened, when, and where earlier invoices are.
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
          title={`Your billing moved to ClickHouse on ${formatBillingDate(migration.startDate)}`}
          actions={actions}
        >
          ClickHouse, Inc. bills your plan once per calendar month. Earlier
          invoices came from Langfuse GmbH. Contact support for a copy.
        </Banner>
      </div>
    );
  }

  return (
    <div className="mt-6 mb-4">
      <Banner
        variant="info"
        title={`Your billing moves to ClickHouse on ${formatBillingDateTime(migration.startDate)}`}
        actions={actions}
      >
        <div className="space-y-1">
          <p>
            Only the company that bills you changes. Your {planLabel} plan,
            prices, projects and data stay the same, and until then nothing
            changes.
          </p>
          <p>
            At that time, Langfuse GmbH sends a final invoice for any usage
            above what your plan includes. ClickHouse, Inc. continues your plan
            and bills it once per calendar month.
          </p>
          <p>
            Until the move, plan changes, cancellations and payment or address
            updates are paused. Contact support if you need one.
          </p>
        </div>
      </Banner>
    </div>
  );
};
