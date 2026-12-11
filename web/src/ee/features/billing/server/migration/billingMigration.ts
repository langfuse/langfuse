import type Stripe from "stripe";

import {
  type ChbPlanCode,
  CloudConfigMigrationSchema,
  parseDbOrg,
  type ParsedOrganization,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { logger, traceException } from "@langfuse/shared/src/server";

import { mapStripeProductIdToChbPlanCode } from "@/src/ee/features/billing/utils/chbCatalogue";
import { stripeClient } from "@/src/ee/features/billing/utils/stripe";
import { env } from "@/src/env.mjs";
import { auditLog } from "@/src/features/audit-logs/auditLog";

/**
 * Langfuse's side of moving a Stripe-billed org to ClickHouse Billing (CHB).
 * An operator runs it around CHB's `/migrate` call, one org at a time:
 *
 * 1. Preflight cross-checks the org's stored Stripe state against the live
 *    subscription and returns what `/migrate` must be called with. It writes
 *    nothing.
 * 2. The operator calls `/migrate` on CHB's billing-api. It attaches the plan
 *    from `startDate`, the end of the current Stripe period, and returns the
 *    CHB organization.
 * 3. Schedule repeats the checks, stores the migration on the org, then sets
 *    the Stripe subscription to end at that period end, so the org is never
 *    billed by both. The migration is stored first: an org that is set to
 *    cancel but not marked as migrating would drop to Hobby at the period end.
 *
 * Both calls are safe to repeat. The switch to CHB billing happens at
 * `startDate`, in the CHB webhook handler.
 */

// `/migrate` only accepts a future start, and the operator needs time to run
// all three steps before it.
const MIN_LEAD_TIME_MS = 60 * 60 * 1000;

// Langfuse sets this on each customer before Stripe copies it to the CHB
// Stripe account. CHB acknowledges webhook events of a marked customer it has
// not linked yet instead of failing them.
const MIGRATION_MARKER = { key: "migratedFrom", value: "langfuse" } as const;

const AUDIT_ACTOR = "admin-api-billing-migration";

type MigrateParams = {
  stripeCustomerId: string;
  planCode: ChbPlanCode;
  startDate: string;
};

type BillingMigrationCheck = {
  orgId: string;
  // Each one blocks the migration.
  problems: string[];
  // Not blocking, but worth a look before calling `/migrate`.
  warnings: string[];
  // What `/migrate` must be called with, as far as it could be determined.
  migrate: MigrateParams | null;
};

type BillingMigrationScheduleResult = BillingMigrationCheck & {
  scheduled: boolean;
};

type OrgInspection = {
  check: BillingMigrationCheck;
  // The Stripe ids the migration records; null when the org has none.
  fromStripe: {
    customerId: string;
    subscriptionId: string;
    productId: string;
  } | null;
  // The subscription already ends at its period end, or earlier.
  cancellationSet: boolean;
};

function requireStripeClient(): Stripe {
  if (!stripeClient) {
    throw new Error("Billing migration needs a configured Stripe client");
  }
  return stripeClient;
}

async function findOrg(orgId: string): Promise<ParsedOrganization | null> {
  const org = await prisma.organization.findUnique({ where: { id: orgId } });
  return org ? parseDbOrg(org) : null;
}

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

/** Every check that does not depend on an earlier migration of the org. */
async function inspectOrg(
  parsedOrg: ParsedOrganization,
  stripe: Stripe,
): Promise<OrgInspection> {
  const problems: string[] = [];
  const warnings: string[] = [];
  const cloudConfig = parsedOrg.cloudConfig;

  if (cloudConfig?.clickhouse) {
    problems.push("The org already has ClickHouse billing state.");
  }
  if (cloudConfig?.plan) {
    problems.push(`The org has a manual plan override (${cloudConfig.plan}).`);
  }

  const customerId = cloudConfig?.stripe?.customerId;
  const subscriptionId = cloudConfig?.stripe?.activeSubscriptionId;
  const productId = cloudConfig?.stripe?.activeProductId;
  if (!customerId || !subscriptionId || !productId) {
    problems.push("The org has no active Stripe subscription.");
    return {
      check: { orgId: parsedOrg.id, problems, warnings, migrate: null },
      fromStripe: null,
      cancellationSet: false,
    };
  }

  const planCode = mapStripeProductIdToChbPlanCode(productId);
  if (!planCode) {
    problems.push(`Stripe product ${productId} maps to no ClickHouse plan.`);
  }

  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["customer", "items.data.price.product"],
  });

  if (idOf(subscription.customer) !== customerId) {
    problems.push(
      `Subscription ${subscriptionId} belongs to customer ${idOf(subscription.customer)}, not to ${customerId}.`,
    );
  }
  if (subscription.status !== "active") {
    problems.push(
      `Subscription ${subscriptionId} is ${subscription.status}, not active.`,
    );
  }
  if (subscription.schedule) {
    problems.push(
      `Subscription ${subscriptionId} has a pending plan change (schedule ${idOf(subscription.schedule)}).`,
    );
  }
  if (
    subscription.metadata?.orgId &&
    subscription.metadata.orgId !== parsedOrg.id
  ) {
    problems.push(
      `Subscription ${subscriptionId} names org ${subscription.metadata.orgId} in its metadata.`,
    );
  }
  if (
    subscription.metadata?.cloudRegion &&
    subscription.metadata.cloudRegion !== env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION
  ) {
    problems.push(
      `Subscription ${subscriptionId} belongs to region ${subscription.metadata.cloudRegion}.`,
    );
  }
  if ((subscription.discounts ?? []).length > 0) {
    warnings.push(`Subscription ${subscriptionId} has a discount.`);
  }

  const customer = subscription.customer;
  if (typeof customer === "string" || customer.deleted) {
    problems.push(`Customer ${customerId} is deleted.`);
  } else if (
    customer.metadata?.[MIGRATION_MARKER.key] !== MIGRATION_MARKER.value
  ) {
    problems.push(
      `Customer ${customerId} lacks the metadata ${MIGRATION_MARKER.key}: ${MIGRATION_MARKER.value}, which has to be set before Stripe copies the customer.`,
    );
  }

  const items = subscription.items.data;
  // Same split as the Stripe webhook: the plan is the item that is not metered.
  const planItem = items.find(
    (item) => item.price.recurring?.usage_type !== "metered",
  );
  if (idOf(planItem?.price.product) !== productId) {
    problems.push(
      `Subscription ${subscriptionId} bills product ${idOf(planItem?.price.product)}, not the stored ${productId}.`,
    );
  }
  for (const item of items) {
    const { recurring, product } = item.price;
    if (recurring?.interval !== "month" || recurring.interval_count !== 1) {
      problems.push(`Price ${item.price.id} is not billed monthly.`);
    }
    // Checkout subscribes at each product's default price, so anything else
    // was set up by hand.
    const defaultPriceId =
      typeof product === "string" || product.deleted
        ? null
        : idOf(product.default_price);
    if (item.price.id !== defaultPriceId) {
      problems.push(
        `Price ${item.price.id} is not the standard price of its product.`,
      );
    }
  }

  const periodEnds = new Set(items.map((item) => item.current_period_end));
  const periodEnd = planItem?.current_period_end;
  const startDate = periodEnd ? new Date(periodEnd * 1000) : null;
  if (periodEnds.size !== 1) {
    problems.push(
      `The items of subscription ${subscriptionId} end their periods at different times.`,
    );
  }
  if (!startDate) {
    problems.push(`Subscription ${subscriptionId} has no current period end.`);
  } else if (startDate.getTime() - Date.now() < MIN_LEAD_TIME_MS) {
    problems.push(
      `The current period ends at ${startDate.toISOString()}, less than an hour from now.`,
    );
  }

  const openInvoices = await stripe.invoices.list({
    customer: customerId,
    status: "open",
    limit: 10,
  });
  if (openInvoices.data.length > 0) {
    warnings.push(
      `Customer ${customerId} has ${openInvoices.data.length}${openInvoices.has_more ? "+" : ""} open invoice(s).`,
    );
  }

  return {
    check: {
      orgId: parsedOrg.id,
      problems,
      warnings,
      migrate:
        planCode && startDate
          ? {
              stripeCustomerId: customerId,
              planCode,
              startDate: startDate.toISOString(),
            }
          : null,
    },
    fromStripe: { customerId, subscriptionId, productId },
    cancellationSet:
      subscription.cancel_at_period_end || subscription.cancel_at != null,
  };
}

/**
 * Checks whether the org can be migrated and returns what `/migrate` must be
 * called with. Writes nothing. Null when the org does not exist in this
 * region.
 */
export async function preflightBillingMigration(
  orgId: string,
): Promise<BillingMigrationCheck | null> {
  const stripe = requireStripeClient();
  const parsedOrg = await findOrg(orgId);
  if (!parsedOrg) return null;

  const { check, cancellationSet } = await inspectOrg(parsedOrg, stripe);

  const existing = parsedOrg.cloudConfig?.migration;
  if (existing) {
    check.problems.push(
      `A migration to ClickHouse organization ${existing.chbOrganizationId} is already ${existing.status} for ${existing.startDate}.`,
    );
  } else if (cancellationSet) {
    check.problems.push("The Stripe subscription is already set to cancel.");
  }

  return check;
}

/**
 * Stores a migration that `/migrate` attached for `startDate` and sets the
 * Stripe subscription to end then. Repeating the call for the same migration
 * finishes whatever an earlier call left undone. Null when the org does not
 * exist in this region.
 */
export async function scheduleBillingMigration(params: {
  orgId: string;
  chbOrganizationId: string;
  planCode: ChbPlanCode;
  startDate: string;
}): Promise<BillingMigrationScheduleResult | null> {
  const stripe = requireStripeClient();
  const parsedOrg = await findOrg(params.orgId);
  if (!parsedOrg) return null;

  const { check, fromStripe, cancellationSet } = await inspectOrg(
    parsedOrg,
    stripe,
  );

  const existing = parsedOrg.cloudConfig?.migration;
  const isRepeat =
    existing?.status === "scheduled" &&
    existing.chbOrganizationId === params.chbOrganizationId &&
    existing.planCode === params.planCode &&
    Date.parse(existing.startDate) === Date.parse(params.startDate);

  if (existing && !isRepeat) {
    check.problems.push(
      `A different migration, to ClickHouse organization ${existing.chbOrganizationId}, is already ${existing.status} for ${existing.startDate}.`,
    );
  }
  if (cancellationSet && !isRepeat) {
    check.problems.push("The Stripe subscription is already set to cancel.");
  }
  if (
    check.migrate &&
    Date.parse(check.migrate.startDate) !== Date.parse(params.startDate)
  ) {
    check.problems.push(
      `startDate ${params.startDate} is not the end of the Stripe period, ${check.migrate.startDate}.`,
    );
  }
  if (check.migrate && check.migrate.planCode !== params.planCode) {
    check.problems.push(
      `planCode ${params.planCode} is not the org's plan, ${check.migrate.planCode}.`,
    );
  }

  if (check.problems.length > 0 || !fromStripe) {
    return { ...check, scheduled: false };
  }

  if (!isRepeat) {
    const migration = CloudConfigMigrationSchema.parse({
      status: "scheduled",
      chbOrganizationId: params.chbOrganizationId,
      planCode: params.planCode,
      startDate: new Date(params.startDate).toISOString(),
      scheduledAt: new Date().toISOString(),
      fromStripe,
    });
    const updatedCloudConfig = { ...parsedOrg.cloudConfig, migration };

    await prisma.organization.update({
      where: { id: parsedOrg.id },
      data: { cloudConfig: updatedCloudConfig },
    });

    // The migration stands; a missing audit row is surfaced, not retried.
    try {
      await auditLog({
        userId: AUDIT_ACTOR,
        orgId: parsedOrg.id,
        resourceType: "organization",
        resourceId: parsedOrg.id,
        action: "BillingService.migration.schedule",
        before: parsedOrg.cloudConfig,
        after: updatedCloudConfig,
      });
    } catch (error) {
      logger.error(
        `[Billing Migration] Failed to write the audit log for org ${parsedOrg.id}`,
        error,
      );
      traceException(error);
    }
  }

  if (!cancellationSet) {
    await stripe.subscriptions.update(
      fromStripe.subscriptionId,
      { cancel_at_period_end: true },
      {
        idempotencyKey: `billing-migration-${fromStripe.subscriptionId}-${params.startDate}`,
      },
    );
  }

  logger.info(
    `[Billing Migration] Scheduled org ${parsedOrg.id} for ClickHouse organization ${params.chbOrganizationId} at ${params.startDate}`,
  );

  return { ...check, scheduled: true };
}
