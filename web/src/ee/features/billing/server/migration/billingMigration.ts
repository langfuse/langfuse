import type Stripe from "stripe";
import { z } from "zod";

import {
  type ChbPlanCode,
  CloudConfigMigrationSchema,
  parseDbOrg,
  type ParsedOrganization,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { logger, traceException } from "@langfuse/shared/src/server";

import {
  type ChbApiClient,
  ChbApiError,
  type ChbAttachedPlan,
  getChbApiClient,
} from "@/src/ee/features/billing/server/chb/chbApiClient";
import { mapStripeProductIdToChbPlanCode } from "@/src/ee/features/billing/utils/chbCatalogue";
import { stripeClient } from "@/src/ee/features/billing/utils/stripe";
import { env } from "@/src/env.mjs";
import { auditLog } from "@/src/features/audit-logs/auditLog";

/**
 * Langfuse's side of moving a Stripe-billed org to ClickHouse Billing (CHB),
 * one org at a time:
 *
 * 1. Preflight cross-checks the org's stored Stripe state against the live
 *    subscription and returns what schedule would send to CHB's `/migrate`.
 *    It writes nothing.
 * 2. Schedule repeats the checks and calls `/migrate`, which attaches the plan
 *    in CHB from `startDate`, the end of the current Stripe period, and
 *    returns the CHB organization. Schedule then stores the migration on the
 *    org and sets the Stripe subscription to end at that period end, so the
 *    org is never billed by both. The migration is stored first: an org that
 *    is set to cancel but not marked as migrating would drop to Hobby at the
 *    period end.
 *
 * Schedule is safe to repeat. CHB answers a repeated `/migrate` for the same
 * Stripe customer with the same organization, and once the migration is
 * stored, a repeat skips `/migrate` and finishes the Stripe cancellation,
 * however close the start has come. The switch to CHB billing happens at
 * `startDate`, in the CHB webhook handler.
 *
 * Once `/migrate` went through, CHB bills the org from `startDate` whatever
 * happens here. A later step that fails names that deadline, because only a
 * repeat before it keeps the org from being billed twice. After it, a repeated
 * `/migrate` changes nothing, so schedule reads the attached plan back and
 * refuses one that starts on another day or bills another plan.
 */

// Schedule has to finish, and Stripe accept the cancellation, before the
// period ends at `startDate`.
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
  // CHB names and contacts the organization by these when it creates it.
  email: string;
  name: string;
};

type BillingMigrationCheck = {
  orgId: string;
  // Each one blocks the migration.
  problems: string[];
  // Not blocking, but worth a look before scheduling.
  warnings: string[];
  // What schedule sends to `/migrate`, as far as it could be determined.
  migrate: MigrateParams | null;
};

type BillingMigrationScheduleResult = BillingMigrationCheck & {
  scheduled: boolean;
  chbOrganizationId: string | null;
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
  // Stripe already ends the subscription at its period end.
  cancellationSet: boolean;
  // When Stripe ends the subscription instead, if at another time.
  otherCancelAt: string | null;
};

function requireStripeClient(): Stripe {
  if (!stripeClient) {
    throw new Error("Billing migration needs a configured Stripe client");
  }
  return stripeClient;
}

function requireChbClient(): ChbApiClient {
  const client = getChbApiClient();
  if (!client) {
    throw new Error("Billing migration needs the ClickHouse billing API");
  }
  return client;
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
  otherCancelAt: null,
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

// A trial ends at its period end like a paid period, so it moves the same
// way. Every other status owes money, was never paid or no longer bills.
const MIGRATABLE_STATUSES: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "active",
  "trialing",
]);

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
  if (!MIGRATABLE_STATUSES.has(subscription.status)) {
    problems.push(
      `Subscription ${id} is ${subscription.status}, not active or trialing.`,
    );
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
  const problems: string[] = [];
  if (customer.metadata?.[MIGRATION_MARKER.key] !== MIGRATION_MARKER.value) {
    problems.push(
      `Customer ${customerId} lacks the metadata ${MIGRATION_MARKER.key}: ${MIGRATION_MARKER.value}, which has to be set before Stripe copies the customer.`,
    );
  }
  if (!customer.email) {
    problems.push(`Customer ${customerId} has no email, which /migrate needs.`);
  }
  return problems;
}

const customerEmail = (customer: Stripe.Subscription["customer"]) =>
  typeof customer === "string" || customer.deleted ? null : customer.email;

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
 * Whether Stripe already ends the subscription at its period end, and when it
 * ends it otherwise, e.g. at a date set by hand in the Stripe dashboard.
 */
function readCancellation(
  subscription: Stripe.Subscription,
  periodEnd: Date | null,
): Pick<OrgInspection, "cancellationSet" | "otherCancelAt"> {
  const cancelAt = subscription.cancel_at;
  const atPeriodEnd =
    subscription.cancel_at_period_end ||
    (cancelAt != null && cancelAt * 1000 === periodEnd?.getTime());
  if (atPeriodEnd) return { cancellationSet: true, otherCancelAt: null };
  return {
    cancellationSet: false,
    otherCancelAt:
      cancelAt == null ? null : new Date(cancelAt * 1000).toISOString(),
  };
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
  const email = customerEmail(subscription.customer);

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
    planCode && period.startDate && email
      ? {
          stripeCustomerId: stored.customerId,
          planCode,
          startDate: period.startDate.toISOString(),
          email,
          name: parsedOrg.name,
        }
      : null;

  return {
    check: { orgId: parsedOrg.id, problems, warnings, migrate },
    fromStripe: stored,
    ...readCancellation(subscription, period.startDate),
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

const existingMigrationProblem = (existing: Migration) =>
  `A migration to ClickHouse organization ${existing.chbOrganizationId} is already ${existing.status} for ${existing.startDate}.`;

/** What blocks a new migration beyond the org's own checks. */
function newMigrationProblems(inspection: OrgInspection): string[] {
  return [
    ...leadTimeProblems(inspection.check.migrate),
    ...(inspection.cancellationSet || inspection.otherCancelAt
      ? ["The Stripe subscription is already set to cancel."]
      : []),
  ];
}

/** How the org drifted from the migration schedule stored for it. */
function driftProblems(
  existing: Migration,
  inspection: OrgInspection,
): string[] {
  const { migrate } = inspection.check;
  const subscriptionId = inspection.fromStripe?.subscriptionId;
  const problems: string[] = [];
  if (subscriptionId && subscriptionId !== existing.fromStripe.subscriptionId) {
    problems.push(
      `The stored migration moves subscription ${existing.fromStripe.subscriptionId}, but the org bills through ${subscriptionId}.`,
    );
  }
  if (
    migrate &&
    Date.parse(migrate.startDate) !== Date.parse(existing.startDate)
  ) {
    problems.push(
      `The stored migration starts at ${existing.startDate}, but the Stripe period ends at ${migrate.startDate}.`,
    );
  }
  if (migrate && migrate.planCode !== existing.planCode) {
    problems.push(
      `The stored migration attached ${existing.planCode}, but the org's plan is ${migrate.planCode}.`,
    );
  }
  if (inspection.otherCancelAt) {
    problems.push(
      `The Stripe subscription ends at ${inspection.otherCancelAt}, not at the migration's start ${existing.startDate}. Clear that date in Stripe, then repeat schedule.`,
    );
  }
  return problems;
}

/**
 * What blocks schedule: for a new migration what blocks preflight, for a
 * stored one any drift since.
 */
function scheduleProblems(
  existing: Migration | null,
  inspection: OrgInspection,
): string[] {
  if (!existing) return newMigrationProblems(inspection);
  switch (existing.status) {
    case "switched":
      return [existingMigrationProblem(existing)];
    case "scheduled":
      return driftProblems(existing, inspection);
  }
}

// CHB answers 400 and 409 when it refuses the migration as asked. Any other
// failure leaves nothing that a repeated call cannot finish.
const CHB_REFUSAL_STATUSES = new Set([400, 409]);

const ChbErrorBodySchema = z.object({ error: z.string() });

/**
 * Calls `/migrate`, which attaches the plan in CHB from `startDate`. A refusal
 * becomes a problem; any other failure throws.
 */
async function attachPlanInChb(
  chb: ChbApiClient,
  migrate: MigrateParams,
): Promise<{ chbOrganizationId: string } | { problem: string }> {
  try {
    const { organizationId } = await chb.migrate(migrate);
    return { chbOrganizationId: organizationId };
  } catch (error) {
    if (
      !(error instanceof ChbApiError) ||
      !CHB_REFUSAL_STATUSES.has(error.status)
    ) {
      throw error;
    }
    const reason = ChbErrorBodySchema.safeParse(error.body);
    return {
      problem: `ClickHouse billing refused /migrate with status ${error.status}: ${reason.success ? reason.data.error : "no reason given"}`,
    };
  }
}

/**
 * A step after `/migrate` failed. CHB bills the org from `startDate` either
 * way, so schedule has to be repeated before then, or Stripe and CHB both bill
 * the org.
 */
export class BillingMigrationIncompleteError extends Error {
  constructor(
    readonly chbOrganizationId: string,
    readonly startDate: string,
    step: string,
    cause: unknown,
  ) {
    super(
      `ClickHouse billing bills organization ${chbOrganizationId} from ${startDate}, but ${step} failed: ${cause instanceof Error ? cause.message : String(cause)}. Repeat schedule before ${startDate}.`,
      { cause },
    );
    this.name = "BillingMigrationIncompleteError";
  }
}

/** Runs a step that follows `/migrate`, naming the deadline when it fails. */
async function afterMigrate<T>(
  attached: { chbOrganizationId: string; startDate: string },
  step: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new BillingMigrationIncompleteError(
      attached.chbOrganizationId,
      attached.startDate,
      step,
      error,
    );
  }
}

const utcDay = (date: string) => new Date(date).toISOString().slice(0, 10);

/** The plan CHB attached, or null while none is live yet. */
async function readAttachedPlan(
  chb: ChbApiClient,
  chbOrganizationId: string,
): Promise<ChbAttachedPlan | null> {
  try {
    return await chb.getAttachedPlan({ chOrganizationId: chbOrganizationId });
  } catch (error) {
    if (error instanceof ChbApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * `/migrate` answers a repeat for a finished migration without looking at the
 * plan or start it was sent. Another start day or plan in CHB means an earlier
 * call attached it and the org was never scheduled here; storing this
 * migration would keep Stripe billing until the new start and never switch the
 * org.
 */
async function attachedPlanProblems(
  chb: ChbApiClient,
  chbOrganizationId: string,
  migrate: MigrateParams,
): Promise<string[]> {
  const attached = await readAttachedPlan(chb, chbOrganizationId);
  const mismatches: string[] = [];
  if (
    attached?.startDate &&
    utcDay(attached.startDate) !== utcDay(migrate.startDate)
  ) {
    mismatches.push(
      `ClickHouse organization ${chbOrganizationId} bills its plan from ${attached.startDate}, but the Stripe period ends at ${migrate.startDate}, so Stripe bills the time in between too.`,
    );
  }
  if (attached?.plan?.code && attached.plan.code !== migrate.planCode) {
    mismatches.push(
      `ClickHouse organization ${chbOrganizationId} bills ${attached.plan.code}, but the org's plan is ${migrate.planCode}.`,
    );
  }
  if (mismatches.length === 0) return [];
  return [
    `${mismatches.join(" ")} An earlier /migrate call attached that plan. Nothing was stored or cancelled; the org needs a manual fix.`,
  ];
}

function newMigration(
  migrate: MigrateParams,
  chbOrganizationId: string,
  fromStripe: StripeIds,
) {
  return CloudConfigMigrationSchema.parse({
    status: "scheduled",
    chbOrganizationId,
    planCode: migrate.planCode,
    startDate: migrate.startDate,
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

type NotStored = { problems: string[]; chbOrganizationId: string | null };

/**
 * The org's migration, stored once `/migrate` attached the plan. A stored one
 * means `/migrate` went through before, so a repeat does not call it again.
 */
async function ensureMigration(args: {
  parsedOrg: ParsedOrganization;
  existing: Migration | null;
  migrate: MigrateParams;
  fromStripe: StripeIds;
  chb: ChbApiClient;
}): Promise<{ migration: Migration } | NotStored> {
  if (args.existing) return { migration: args.existing };

  const attached = await attachPlanInChb(args.chb, args.migrate);
  if ("problem" in attached) {
    return { problems: [attached.problem], chbOrganizationId: null };
  }
  const { chbOrganizationId } = attached;
  const deadline = { chbOrganizationId, startDate: args.migrate.startDate };

  const mismatches = await afterMigrate(
    deadline,
    "reading its attached plan back",
    () => attachedPlanProblems(args.chb, chbOrganizationId, args.migrate),
  );
  if (mismatches.length > 0) {
    return { problems: mismatches, chbOrganizationId };
  }

  const migration = newMigration(
    args.migrate,
    chbOrganizationId,
    args.fromStripe,
  );
  const stored = await afterMigrate(deadline, "storing the migration", () =>
    storeMigration(args.parsedOrg.id, migration),
  );
  if (!stored) {
    return {
      problems: ["Another migration was stored for the org meanwhile."],
      chbOrganizationId,
    };
  }
  await auditSchedule(args.parsedOrg, migration);
  return { migration };
}

const notScheduled = (
  check: BillingMigrationCheck,
  chbOrganizationId: string | null = null,
): BillingMigrationScheduleResult => ({
  ...check,
  scheduled: false,
  chbOrganizationId,
});

/**
 * Checks whether the org can be migrated and returns what schedule would send
 * to `/migrate`. Writes nothing. Null when the org does not exist in this
 * region.
 */
export async function preflightBillingMigration(
  orgId: string,
): Promise<BillingMigrationCheck | null> {
  const stripe = requireStripeClient();
  const parsedOrg = await findOrg(orgId);
  if (!parsedOrg) return null;

  const inspection = await inspectOrg(parsedOrg, stripe);
  const existing = parsedOrg.cloudConfig?.migration;
  return withProblems(
    inspection.check,
    existing
      ? [existingMigrationProblem(existing)]
      : newMigrationProblems(inspection),
  );
}

/**
 * Attaches the plan in CHB through `/migrate`, stores the migration and sets
 * the Stripe subscription to end at `startDate`. Repeating the call finishes
 * whatever an earlier call left undone. Null when the org does not exist in
 * this region.
 */
export async function scheduleBillingMigration(
  orgId: string,
): Promise<BillingMigrationScheduleResult | null> {
  const stripe = requireStripeClient();
  const chb = requireChbClient();
  const parsedOrg = await findOrg(orgId);
  if (!parsedOrg) return null;

  const inspection = await inspectOrg(parsedOrg, stripe);
  const { fromStripe, cancellationSet } = inspection;
  const existing = parsedOrg.cloudConfig?.migration ?? null;
  const check = withProblems(
    inspection.check,
    scheduleProblems(existing, inspection),
  );
  if (check.problems.length > 0 || !fromStripe || !check.migrate) {
    return notScheduled(check);
  }

  const outcome = await ensureMigration({
    parsedOrg,
    existing,
    migrate: check.migrate,
    fromStripe,
    chb,
  });
  if ("problems" in outcome) {
    return notScheduled(
      withProblems(check, outcome.problems),
      outcome.chbOrganizationId,
    );
  }

  // No idempotency key: setting the flag again is harmless, and a repeat has
  // to set it again once the cancellation was undone.
  if (!cancellationSet) {
    await afterMigrate(
      outcome.migration,
      "setting the Stripe subscription to cancel",
      () =>
        stripe.subscriptions.update(fromStripe.subscriptionId, {
          cancel_at_period_end: true,
        }),
    );
  }

  const { chbOrganizationId, startDate } = outcome.migration;
  logger.info(
    `[Billing Migration] Scheduled org ${parsedOrg.id} for ClickHouse organization ${chbOrganizationId} at ${startDate}`,
  );

  return { ...check, scheduled: true, chbOrganizationId };
}
