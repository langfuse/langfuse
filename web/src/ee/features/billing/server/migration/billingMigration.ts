import type Stripe from "stripe";
import type { z } from "zod";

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
 * Both calls are safe to repeat. A repeated schedule finishes what an earlier
 * one left undone, however close the start has come. The switch to CHB
 * billing happens at `startDate`, in the CHB webhook handler.
 */

// `/migrate` only accepts a future start, and the operator needs time to run
// all three steps before it.
const MIN_LEAD_TIME_MS = 60 * 60 * 1000;

// Langfuse sets this on each customer before Stripe copies it to the CHB
// Stripe account. CHB acknowledges webhook events of a marked customer it has
// not linked yet instead of failing them.
const MIGRATION_MARKER = { key: "migratedFrom", value: "langfuse" } as const;

type Migration = z.infer<typeof CloudConfigMigrationSchema>;

type MigrateParams = {
  stripeCustomerId: string;
  planCode: ChbPlanCode;
  startDate: string;
};

type ScheduleParams = {
  orgId: string;
  chbOrganizationId: string;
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

type StripeIds = {
  customerId: string;
  subscriptionId: string;
  productId: string;
};

type OrgInspection = {
  check: BillingMigrationCheck;
  // The Stripe ids the migration records; null when the org cannot migrate.
  fromStripe: StripeIds | null;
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

const withProblems = (
  check: BillingMigrationCheck,
  problems: string[],
): BillingMigrationCheck => ({
  ...check,
  problems: [...check.problems, ...problems],
});

const refused = (orgId: string, problems: string[]): OrgInspection => ({
  check: { orgId, problems, warnings: [], migrate: null },
  fromStripe: null,
  cancellationSet: false,
});

function billingStateProblems(
  cloudConfig: ParsedOrganization["cloudConfig"],
): string[] {
  const problems: string[] = [];
  if (cloudConfig?.clickhouse) {
    problems.push("The org already has ClickHouse billing state.");
  }
  if (cloudConfig?.plan) {
    problems.push(`The org has a manual plan override (${cloudConfig.plan}).`);
  }
  return problems;
}

function storedStripeIds(
  cloudConfig: ParsedOrganization["cloudConfig"],
): StripeIds | null {
  const customerId = cloudConfig?.stripe?.customerId;
  const subscriptionId = cloudConfig?.stripe?.activeSubscriptionId;
  const productId = cloudConfig?.stripe?.activeProductId;
  if (!customerId || !subscriptionId || !productId) return null;
  return { customerId, subscriptionId, productId };
}

function subscriptionProblems(
  subscription: Stripe.Subscription,
  orgId: string,
  stored: StripeIds,
): string[] {
  const id = stored.subscriptionId;
  const problems: string[] = [];
  if (idOf(subscription.customer) !== stored.customerId) {
    problems.push(
      `Subscription ${id} belongs to customer ${idOf(subscription.customer)}, not to ${stored.customerId}.`,
    );
  }
  if (subscription.status !== "active") {
    problems.push(`Subscription ${id} is ${subscription.status}, not active.`);
  }
  if (subscription.schedule) {
    problems.push(
      `Subscription ${id} has a pending plan change (schedule ${idOf(subscription.schedule)}).`,
    );
  }
  const { orgId: namedOrgId, cloudRegion } = subscription.metadata ?? {};
  if (namedOrgId && namedOrgId !== orgId) {
    problems.push(
      `Subscription ${id} names org ${namedOrgId} in its metadata.`,
    );
  }
  if (cloudRegion && cloudRegion !== env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
    problems.push(`Subscription ${id} belongs to region ${cloudRegion}.`);
  }
  return problems;
}

function customerProblems(
  customer: Stripe.Subscription["customer"],
  customerId: string,
): string[] {
  if (typeof customer === "string" || customer.deleted) {
    return [`Customer ${customerId} is deleted.`];
  }
  if (customer.metadata?.[MIGRATION_MARKER.key] !== MIGRATION_MARKER.value) {
    return [
      `Customer ${customerId} lacks the metadata ${MIGRATION_MARKER.key}: ${MIGRATION_MARKER.value}, which has to be set before Stripe copies the customer.`,
    ];
  }
  return [];
}

function priceProblems(price: Stripe.Price): string[] {
  const problems: string[] = [];
  const { recurring, product } = price;
  if (recurring?.interval !== "month" || recurring.interval_count !== 1) {
    problems.push(`Price ${price.id} is not billed monthly.`);
  }
  // Checkout subscribes at each product's default price, so anything else
  // was set up by hand.
  const defaultPriceId =
    typeof product === "string" || product.deleted
      ? null
      : idOf(product.default_price);
  if (price.id !== defaultPriceId) {
    problems.push(
      `Price ${price.id} is not the standard price of its product.`,
    );
  }
  return problems;
}

function itemProblems(
  items: Stripe.SubscriptionItem[],
  stored: StripeIds,
): string[] {
  // The plan is the item that is not metered; legacy single-item
  // subscriptions are refused before this.
  const planItem = items.find(
    (item) => item.price.recurring?.usage_type !== "metered",
  );
  const planProductId = idOf(planItem?.price.product);
  const planProblems =
    planProductId === stored.productId
      ? []
      : [
          `Subscription ${stored.subscriptionId} bills product ${planProductId}, not the stored ${stored.productId}.`,
        ];
  return [
    ...planProblems,
    ...items.flatMap((item) => priceProblems(item.price)),
  ];
}

function readPeriodEnd(subscription: Stripe.Subscription): {
  startDate: Date | null;
  problems: string[];
} {
  const periodEnds = subscription.items.data.map(
    (item) => item.current_period_end,
  );
  const periodEnd = periodEnds[0];
  if (periodEnd === undefined || periodEnds.some((end) => end !== periodEnd)) {
    return {
      startDate: null,
      problems: [
        `The items of subscription ${subscription.id} do not share one period end.`,
      ],
    };
  }
  return { startDate: new Date(periodEnd * 1000), problems: [] };
}

function discountWarnings(subscription: Stripe.Subscription): string[] {
  if ((subscription.discounts ?? []).length === 0) return [];
  return [`Subscription ${subscription.id} has a discount.`];
}

function openInvoiceWarnings(
  openInvoices: Stripe.ApiList<Stripe.Invoice>,
  customerId: string,
): string[] {
  const count = openInvoices.data.length;
  if (count === 0) return [];
  return [
    `Customer ${customerId} has ${count}${openInvoices.has_more ? "+" : ""} open invoice(s).`,
  ];
}

/**
 * Every check of the org against Stripe that holds whatever the org's
 * migration and the clock say.
 */
async function inspectOrg(
  parsedOrg: ParsedOrganization,
  stripe: Stripe,
): Promise<OrgInspection> {
  const cloudConfig = parsedOrg.cloudConfig;
  const stateProblems = billingStateProblems(cloudConfig);
  const stored = storedStripeIds(cloudConfig);
  if (!stored) {
    return refused(parsedOrg.id, [
      ...stateProblems,
      "The org has no active Stripe subscription.",
    ]);
  }
  if (cloudConfig?.stripe?.isLegacySubscription) {
    return refused(parsedOrg.id, [
      ...stateProblems,
      `Subscription ${stored.subscriptionId} is a legacy single-item subscription, which bills plan and usage in one metered price. Move it to a current plan first.`,
    ]);
  }

  const subscription = await stripe.subscriptions.retrieve(
    stored.subscriptionId,
    { expand: ["customer", "items.data.price.product"] },
  );
  const openInvoices = await stripe.invoices.list({
    customer: stored.customerId,
    status: "open",
    limit: 10,
  });
  const planCode = mapStripeProductIdToChbPlanCode(stored.productId);
  const period = readPeriodEnd(subscription);

  const problems = [
    ...stateProblems,
    ...(planCode
      ? []
      : [`Stripe product ${stored.productId} maps to no ClickHouse plan.`]),
    ...subscriptionProblems(subscription, parsedOrg.id, stored),
    ...customerProblems(subscription.customer, stored.customerId),
    ...itemProblems(subscription.items.data, stored),
    ...period.problems,
  ];
  const warnings = [
    ...discountWarnings(subscription),
    ...openInvoiceWarnings(openInvoices, stored.customerId),
  ];
  const migrate =
    planCode && period.startDate
      ? {
          stripeCustomerId: stored.customerId,
          planCode,
          startDate: period.startDate.toISOString(),
        }
      : null;

  return {
    check: { orgId: parsedOrg.id, problems, warnings, migrate },
    fromStripe: stored,
    cancellationSet:
      subscription.cancel_at_period_end || subscription.cancel_at != null,
  };
}

function leadTimeProblems(migrate: MigrateParams | null): string[] {
  if (!migrate) return [];
  if (Date.parse(migrate.startDate) - Date.now() >= MIN_LEAD_TIME_MS) {
    return [];
  }
  return [
    `The current period ends at ${migrate.startDate}, less than an hour from now.`,
  ];
}

/** What blocks a new migration, unless the call repeats the stored one. */
function conflictProblems(
  existing: Migration | null | undefined,
  cancellationSet: boolean,
  isRepeat: boolean,
): string[] {
  if (isRepeat) return [];
  if (existing) {
    return [
      `A migration to ClickHouse organization ${existing.chbOrganizationId} is already ${existing.status} for ${existing.startDate}.`,
    ];
  }
  if (cancellationSet) {
    return ["The Stripe subscription is already set to cancel."];
  }
  return [];
}

function paramProblems(
  migrate: MigrateParams | null,
  params: ScheduleParams,
): string[] {
  if (!migrate) return [];
  const problems: string[] = [];
  if (Date.parse(migrate.startDate) !== Date.parse(params.startDate)) {
    problems.push(
      `startDate ${params.startDate} is not the end of the Stripe period, ${migrate.startDate}.`,
    );
  }
  if (migrate.planCode !== params.planCode) {
    problems.push(
      `planCode ${params.planCode} is not the org's plan, ${migrate.planCode}.`,
    );
  }
  return problems;
}

/** The stored migration is this one, still waiting for its start. */
function isRepeatOf(
  existing: Migration | null | undefined,
  params: ScheduleParams,
): boolean {
  return (
    existing?.status === "scheduled" &&
    existing.chbOrganizationId === params.chbOrganizationId &&
    existing.planCode === params.planCode &&
    Date.parse(existing.startDate) === Date.parse(params.startDate)
  );
}

function newMigration(params: ScheduleParams, fromStripe: StripeIds) {
  return CloudConfigMigrationSchema.parse({
    status: "scheduled",
    chbOrganizationId: params.chbOrganizationId,
    planCode: params.planCode,
    startDate: new Date(params.startDate).toISOString(),
    scheduledAt: new Date().toISOString(),
    fromStripe,
  });
}

/**
 * Sets only the migration key, and only while the org has none, so a billing
 * webhook that wrote since the org was read keeps its write. False when
 * another migration was stored first.
 */
async function storeMigration(
  orgId: string,
  migration: Migration,
): Promise<boolean> {
  const count = await prisma.$executeRaw`
    UPDATE organizations
    SET cloud_config = jsonb_set(
          COALESCE(NULLIF(cloud_config, 'null'::jsonb), '{}'::jsonb),
          '{migration}',
          ${JSON.stringify(migration)}::jsonb,
          true
        ),
        updated_at = NOW()
    WHERE id = ${orgId}
      AND COALESCE(cloud_config -> 'migration', 'null'::jsonb) = 'null'::jsonb
  `;
  return count > 0;
}

// The migration stands without its audit row, so a failed write is surfaced,
// not retried.
async function auditSchedule(
  parsedOrg: ParsedOrganization,
  migration: Migration,
) {
  try {
    await auditLog({
      apiKeyId: "ADMIN_KEY",
      orgId: parsedOrg.id,
      resourceType: "organization",
      resourceId: parsedOrg.id,
      action: "BillingService.migration.schedule",
      before: parsedOrg.cloudConfig,
      after: { ...parsedOrg.cloudConfig, migration },
    });
  } catch (error) {
    logger.error(
      `[Billing Migration] Failed to write the audit log for org ${parsedOrg.id}`,
      error,
    );
    traceException(error);
  }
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
  return withProblems(check, [
    ...leadTimeProblems(check.migrate),
    ...conflictProblems(
      parsedOrg.cloudConfig?.migration,
      cancellationSet,
      false,
    ),
  ]);
}

/**
 * Stores a migration that `/migrate` attached for `startDate` and sets the
 * Stripe subscription to end then. Repeating the call for the same migration
 * finishes whatever an earlier call left undone. Null when the org does not
 * exist in this region.
 */
export async function scheduleBillingMigration(
  params: ScheduleParams,
): Promise<BillingMigrationScheduleResult | null> {
  const stripe = requireStripeClient();
  const parsedOrg = await findOrg(params.orgId);
  if (!parsedOrg) return null;

  const inspection = await inspectOrg(parsedOrg, stripe);
  const { fromStripe, cancellationSet } = inspection;
  const existing = parsedOrg.cloudConfig?.migration;
  const isRepeat = isRepeatOf(existing, params);
  const check = withProblems(inspection.check, [
    ...conflictProblems(existing, cancellationSet, isRepeat),
    // A repeat finishes the stored migration, however close its start is.
    ...(isRepeat ? [] : leadTimeProblems(inspection.check.migrate)),
    ...paramProblems(inspection.check.migrate, params),
  ]);
  if (check.problems.length > 0 || !fromStripe) {
    return { ...check, scheduled: false };
  }

  if (!isRepeat) {
    const migration = newMigration(params, fromStripe);
    const stored = await storeMigration(parsedOrg.id, migration);
    if (!stored) {
      return {
        ...withProblems(check, [
          "Another migration was stored for the org meanwhile.",
        ]),
        scheduled: false,
      };
    }
    await auditSchedule(parsedOrg, migration);
  }

  // No idempotency key: setting the flag again is harmless, and a repeat has
  // to set it again once the cancellation was undone.
  if (!cancellationSet) {
    await stripe.subscriptions.update(fromStripe.subscriptionId, {
      cancel_at_period_end: true,
    });
  }

  logger.info(
    `[Billing Migration] Scheduled org ${parsedOrg.id} for ClickHouse organization ${params.chbOrganizationId} at ${params.startDate}`,
  );

  return { ...check, scheduled: true };
}
