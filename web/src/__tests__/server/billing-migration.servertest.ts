import { randomUUID } from "crypto";
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type ChbPlanCode,
  CloudConfigMigrationSchema,
  parseDbOrg,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";

import type * as ChbApiClientModule from "@/src/ee/features/billing/server/chb/chbApiClient";

const mocks = vi.hoisted(() => ({
  retrieveSubscription: vi.fn(),
  updateSubscription: vi.fn(),
  listInvoices: vi.fn(),
  migrate: vi.fn(),
  getAttachedPlan: vi.fn(),
}));

vi.mock("@/src/ee/features/billing/utils/stripe", () => ({
  stripeClient: {
    subscriptions: {
      retrieve: mocks.retrieveSubscription,
      update: mocks.updateSubscription,
    },
    invoices: { list: mocks.listInvoices },
  },
}));

vi.mock(
  "@/src/ee/features/billing/server/chb/chbApiClient",
  async (importOriginal) => ({
    ...(await importOriginal<typeof ChbApiClientModule>()),
    getChbApiClient: () => ({
      migrate: mocks.migrate,
      getAttachedPlan: mocks.getAttachedPlan,
    }),
  }),
);

import {
  ChbApiError,
  ChbPaymentRequiredError,
} from "@/src/ee/features/billing/server/chb/chbApiClient";
import {
  BillingMigrationIncompleteError,
  preflightBillingMigration,
  scheduleBillingMigration,
} from "@/src/ee/features/billing/server/migration/billingMigration";
import { mapStripeProductIdToChbPlanCode } from "@/src/ee/features/billing/utils/chbCatalogue";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";

const proProductId = stripeProducts.find(
  (product) => product.mappedPlan === "cloud:pro",
)?.stripeProductId as string;
const proPlanCode = mapStripeProductIdToChbPlanCode(
  proProductId,
) as ChbPlanCode;

const monthlyItem = (args: {
  priceId: string;
  productId: string;
  usageType: "licensed" | "metered";
  periodEnd: number;
}) => ({
  price: {
    id: args.priceId,
    product: { id: args.productId, default_price: args.priceId },
    recurring: {
      usage_type: args.usageType,
      interval: "month",
      interval_count: 1,
    },
  },
  current_period_end: args.periodEnd,
});

describe("billing migration admin steps", () => {
  let orgId: string;
  let customerId: string;
  let subscriptionId: string;
  const chbOrganizationId = randomUUID();
  // Three days out, on a whole second like Stripe's timestamps
  const periodEnd = Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60;
  const startDate = new Date(periodEnd * 1000).toISOString();

  const subscription = (
    cancelAtPeriodEnd: boolean,
    end = periodEnd,
    cancelAt: number | null = null,
  ) =>
    ({
      id: subscriptionId,
      status: "active",
      customer: {
        id: customerId,
        email: "billing@example.com",
        metadata: { migratedFrom: "langfuse" },
      },
      schedule: null,
      cancel_at_period_end: cancelAtPeriodEnd,
      cancel_at: cancelAt,
      discounts: [],
      metadata: { orgId },
      items: {
        data: [
          monthlyItem({
            priceId: "price_plan",
            productId: proProductId,
            usageType: "licensed",
            periodEnd: end,
          }),
          monthlyItem({
            priceId: "price_usage",
            productId: "prod_usage",
            usageType: "metered",
            periodEnd: end,
          }),
        ],
      },
    }) as unknown as Stripe.Subscription;

  const stripeState = () => ({
    customerId,
    activeSubscriptionId: subscriptionId,
    activeProductId: proProductId,
    activeUsageProductId: "prod_usage",
    subscriptionStatus: "active",
  });

  const storedCloudConfig = async () =>
    parseDbOrg(
      await prisma.organization.findUniqueOrThrow({ where: { id: orgId } }),
    ).cloudConfig;
  const storedMigration = async () => (await storedCloudConfig())?.migration;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.listInvoices.mockResolvedValue({ data: [], has_more: false });
    mocks.migrate.mockResolvedValue({ organizationId: chbOrganizationId });
    // Until its start, the migrated plan is not live in CHB.
    mocks.getAttachedPlan.mockRejectedValue(
      new ChbApiError("No attached plan exists for this organization", 404),
    );

    orgId = randomUUID();
    customerId = `cus_test_${randomUUID()}`;
    subscriptionId = `sub_test_${randomUUID()}`;
    await prisma.organization.create({
      data: {
        id: orgId,
        name: `billing-migration-${orgId}`,
        cloudConfig: { stripe: stripeState() },
      },
    });
  });

  afterEach(async () => {
    await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  });

  it("lets a subscription in its trial through the preflight", async () => {
    mocks.retrieveSubscription.mockResolvedValue({
      ...subscription(false),
      status: "trialing",
    });

    const preflight = await preflightBillingMigration(orgId);

    expect(preflight?.problems).toEqual([]);
    expect(preflight?.migrate?.startDate).toBe(startDate);
  });

  it("schedules an eligible org once, however often schedule is called", async () => {
    mocks.retrieveSubscription.mockResolvedValue(subscription(false));

    const preflight = await preflightBillingMigration(orgId);
    expect(preflight?.problems).toEqual([]);
    expect(preflight?.migrate).toEqual({
      stripeCustomerId: customerId,
      planCode: proPlanCode,
      startDate,
      email: "billing@example.com",
      name: `billing-migration-${orgId}`,
    });

    expect(await scheduleBillingMigration(orgId)).toMatchObject({
      scheduled: true,
      chbOrganizationId,
    });
    expect(mocks.migrate).toHaveBeenCalledTimes(1);
    expect(mocks.migrate).toHaveBeenCalledWith(preflight?.migrate);
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);
    expect(mocks.updateSubscription).toHaveBeenCalledWith(subscriptionId, {
      cancel_at_period_end: true,
    });
    const migration = await storedMigration();
    expect(migration).toMatchObject({
      status: "scheduled",
      chbOrganizationId,
      planCode: proPlanCode,
      startDate,
      fromStripe: { customerId, subscriptionId, productId: proProductId },
    });

    // A repeat, e.g. after a timeout: Stripe already reports the cancellation.
    mocks.retrieveSubscription.mockResolvedValue(subscription(true));
    expect(await scheduleBillingMigration(orgId)).toMatchObject({
      scheduled: true,
      chbOrganizationId,
    });
    expect(mocks.migrate).toHaveBeenCalledTimes(1);
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);
    expect((await storedMigration())?.scheduledAt).toBe(migration?.scheduledAt);
  });

  it("refuses an org whose subscription is already set to cancel", async () => {
    mocks.retrieveSubscription.mockResolvedValue(subscription(true));

    const preflight = await preflightBillingMigration(orgId);
    expect(preflight?.problems).toContain(
      "The Stripe subscription is already set to cancel.",
    );

    const result = await scheduleBillingMigration(orgId);
    expect(result?.scheduled).toBe(false);
    expect(mocks.migrate).not.toHaveBeenCalled();
    expect(mocks.updateSubscription).not.toHaveBeenCalled();
    expect(await storedMigration()).toBeFalsy();
  });

  it("changes nothing when ClickHouse billing refuses the migration", async () => {
    mocks.retrieveSubscription.mockResolvedValue(subscription(false));
    mocks.migrate.mockRejectedValueOnce(
      new ChbPaymentRequiredError({
        error: "The Stripe customer has no payment method",
      }),
    );

    const result = await scheduleBillingMigration(orgId);

    expect(result?.scheduled).toBe(false);
    expect(result?.problems).toEqual([
      expect.stringContaining("The Stripe customer has no payment method"),
    ]);
    expect(mocks.updateSubscription).not.toHaveBeenCalled();
    expect(await storedMigration()).toBeFalsy();
  });

  it("names the deadline when the migration cannot be stored after /migrate", async () => {
    mocks.retrieveSubscription.mockResolvedValue(subscription(false));
    const executeRaw = vi
      .spyOn(prisma, "$executeRaw")
      .mockRejectedValueOnce(new Error("connection lost"));

    const failure = scheduleBillingMigration(orgId);

    await expect(failure).rejects.toBeInstanceOf(
      BillingMigrationIncompleteError,
    );
    await expect(failure).rejects.toMatchObject({
      chbOrganizationId,
      startDate,
      message: expect.stringContaining(`Repeat schedule before ${startDate}`),
    });
    executeRaw.mockRestore();
    expect(mocks.updateSubscription).not.toHaveBeenCalled();
    expect(await storedMigration()).toBeFalsy();
  });

  it("refuses a repeat after ClickHouse billing started an earlier migration", async () => {
    // An earlier /migrate attached the plan from the previous period end, the
    // migration was never stored, and Stripe has renewed since.
    mocks.retrieveSubscription.mockResolvedValue(subscription(false));
    const earlierStartDay = new Date((periodEnd - 30 * 24 * 60 * 60) * 1000)
      .toISOString()
      .slice(0, 10);
    mocks.getAttachedPlan.mockResolvedValue({
      id: "plan_1",
      startDate: `${earlierStartDay}T00:00:00.000Z`,
      plan: { code: proPlanCode },
    });

    const result = await scheduleBillingMigration(orgId);

    expect(result).toMatchObject({ scheduled: false, chbOrganizationId });
    expect(result?.problems).toEqual([
      expect.stringContaining(
        `bills its plan from ${earlierStartDay}T00:00:00.000Z`,
      ),
    ]);
    expect(mocks.updateSubscription).not.toHaveBeenCalled();
    expect(await storedMigration()).toBeFalsy();
  });

  const storeScheduledMigration = async (end: number) => {
    const migration = CloudConfigMigrationSchema.parse({
      status: "scheduled",
      chbOrganizationId,
      planCode: proPlanCode,
      startDate: new Date(end * 1000).toISOString(),
      scheduledAt: new Date().toISOString(),
      fromStripe: { customerId, subscriptionId, productId: proProductId },
    });
    await prisma.organization.update({
      where: { id: orgId },
      data: { cloudConfig: { stripe: stripeState(), migration } },
    });
  };

  it("finishes the cancellation of a stored migration inside its last hour", async () => {
    // An earlier call stored the migration, then failed to reach Stripe.
    const soonEnd = Math.floor(Date.now() / 1000) + 30 * 60;
    await storeScheduledMigration(soonEnd);
    mocks.retrieveSubscription.mockResolvedValue(subscription(false, soonEnd));

    const result = await scheduleBillingMigration(orgId);

    expect(result).toMatchObject({ scheduled: true, problems: [] });
    expect(mocks.migrate).not.toHaveBeenCalled();
    expect(mocks.updateSubscription).toHaveBeenCalledWith(subscriptionId, {
      cancel_at_period_end: true,
    });
  });

  it("refuses a repeat while Stripe ends the subscription at another date", async () => {
    // A cancellation date set by hand after the migration was stored.
    await storeScheduledMigration(periodEnd);
    const laterEnd = periodEnd + 7 * 24 * 60 * 60;
    mocks.retrieveSubscription.mockResolvedValue(
      subscription(false, periodEnd, laterEnd),
    );

    const result = await scheduleBillingMigration(orgId);

    expect(result?.scheduled).toBe(false);
    expect(result?.problems).toEqual([
      expect.stringContaining(
        `ends at ${new Date(laterEnd * 1000).toISOString()}`,
      ),
    ]);
    expect(mocks.updateSubscription).not.toHaveBeenCalled();
  });

  it("keeps a billing write that lands while schedule checks the org", async () => {
    mocks.retrieveSubscription.mockImplementation(async () => {
      // A Stripe webhook writes the org between schedule's read and its write.
      await prisma.organization.update({
        where: { id: orgId },
        data: {
          cloudConfig: {
            stripe: { ...stripeState(), subscriptionStatus: "past_due" },
          },
        },
      });
      return subscription(false);
    });

    const result = await scheduleBillingMigration(orgId);

    expect(result?.scheduled).toBe(true);
    const cloudConfig = await storedCloudConfig();
    expect(cloudConfig?.stripe?.subscriptionStatus).toBe("past_due");
    expect(cloudConfig?.migration?.status).toBe("scheduled");
  });
});
