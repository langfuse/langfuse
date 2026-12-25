import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { v4 } from "uuid";
import type Stripe from "stripe";
import type * as SharedServer from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { CloudConfigMigrationSchema } from "@langfuse/shared";
import { handleSubscriptionChanged } from "@/src/ee/features/billing/server/stripe/stripeWebhookHandler";
import { env } from "@/src/env.mjs";

const mocks = vi.hoisted(() => ({
  traceException: vi.fn(),
  listCheckoutSessions: vi.fn(),
}));

// traceException is what marks the webhook span as an error in APM, so it is
// the assertion target for "does this miss deserve a human's attention?".
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedServer>()),
  traceException: mocks.traceException,
}));

vi.mock("@/src/ee/features/billing/utils/stripe", () => ({
  stripeClient: {
    checkout: { sessions: { list: mocks.listCheckoutSessions } },
    subscriptions: { update: vi.fn(), retrieve: vi.fn() },
  },
}));

const buildSubscription = (args: {
  orgId: string;
  status?: Stripe.Subscription.Status;
}): Stripe.Subscription =>
  ({
    id: `sub_test_${v4()}`,
    status: args.status ?? "active",
    customer: `cus_test_${v4()}`,
    metadata: {
      orgId: args.orgId,
      cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    },
    items: {
      data: [
        {
          id: `si_test_${v4()}`,
          price: {
            id: `price_test_${v4()}`,
            product: `prod_test_${v4()}`,
            recurring: { usage_type: "licensed" },
          },
        },
      ],
    },
  }) as unknown as Stripe.Subscription;

describe("stripeWebhookHandler.handleSubscriptionChanged", () => {
  let orgId: string;

  beforeEach(async () => {
    orgId = v4();
    await prisma.organization.create({
      data: {
        id: orgId,
        name: `test-org-${orgId}`,
        cloudFreeTierUsageThresholdState: "BLOCKED",
      },
    });
  });

  afterEach(async () => {
    await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  });

  it.each([["active"], ["trialing"]] as const)(
    "clears cloudFreeTierUsageThresholdState when subscription.updated arrives with status=%s",
    async (status) => {
      const subscription = buildSubscription({ orgId, status });

      await handleSubscriptionChanged(subscription, "updated");

      const updated = await prisma.organization.findUniqueOrThrow({
        where: { id: orgId },
      });
      expect(updated.cloudFreeTierUsageThresholdState).toBeNull();
    },
  );

  it("clears cloudFreeTierUsageThresholdState when a paid subscription is created", async () => {
    const subscription = buildSubscription({ orgId, status: "active" });

    await handleSubscriptionChanged(subscription, "created");

    const updated = await prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
    });
    expect(updated.cloudFreeTierUsageThresholdState).toBeNull();
  });

  it.each([
    ["created", "incomplete"],
    ["created", "incomplete_expired"],
    ["updated", "past_due"],
    ["updated", "unpaid"],
  ] as const)(
    "does NOT clear cloudFreeTierUsageThresholdState on subscription.%s with status=%s",
    async (action, status) => {
      const subscription = buildSubscription({ orgId, status });

      await handleSubscriptionChanged(subscription, action);

      const updated = await prisma.organization.findUniqueOrThrow({
        where: { id: orgId },
      });
      // Side-effect assertion: subscriptionStatus is written unconditionally
      // inside the same prisma update that contains the isPaidAndCurrent
      // gate. Asserting it proves the gated branch actually ran, so the
      // "still BLOCKED" check below cannot pass by an early return.
      const stripe = (updated.cloudConfig as { stripe?: unknown } | null)
        ?.stripe as
        | { subscriptionStatus?: string; activeSubscriptionId?: string }
        | undefined;
      expect(stripe?.subscriptionStatus).toBe(status);
      expect(stripe?.activeSubscriptionId).toBe(subscription.id);
      expect(updated.cloudFreeTierUsageThresholdState).toBe("BLOCKED");
    },
  );
});

describe("stripeWebhookHandler for an org moving to ClickHouse billing", () => {
  let orgId: string;

  beforeEach(() => {
    orgId = v4();
    mocks.traceException.mockClear();
  });

  afterEach(async () => {
    await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  });

  // Takes a startDate on a whole second, as a Stripe period end, and so a
  // migration's start, always is.
  const scheduleMigration = async (
    subscription: Stripe.Subscription,
    startDate: Date,
  ) => {
    const customerId = subscription.customer as string;
    const productId = subscription.items.data[0].price.product as string;
    const migration = CloudConfigMigrationSchema.parse({
      status: "scheduled",
      chbOrganizationId: v4(),
      planCode: "LANGFUSE_CORE",
      startDate: startDate.toISOString(),
      scheduledAt: new Date(startDate.getTime() - 86_400_000).toISOString(),
      fromStripe: { customerId, subscriptionId: subscription.id, productId },
    });
    const scheduled = await prisma.organization.create({
      data: {
        id: orgId,
        name: `test-org-${orgId}`,
        cloudBillingCycleAnchor: new Date("2026-11-14T00:00:00.000Z"),
        cloudConfig: {
          stripe: {
            customerId,
            activeSubscriptionId: subscription.id,
            activeProductId: productId,
            subscriptionStatus: "active",
          },
          migration,
        },
      },
    });
    return { migration, scheduled };
  };

  // What CHB's event at the start writes.
  const switchOrg = (
    migration: ReturnType<typeof CloudConfigMigrationSchema.parse>,
  ) =>
    prisma.organization.update({
      where: { id: orgId },
      data: {
        cloudConfig: {
          stripe: null,
          clickhouse: {
            organizationId: migration.chbOrganizationId,
            planCode: "LANGFUSE_CORE",
          },
          migration: {
            ...migration,
            status: "switched",
            switchedAt: migration.startDate,
          },
        },
      },
    });

  const readOrg = () =>
    prisma.organization.findUniqueOrThrow({ where: { id: orgId } });

  it("leaves the org to the switch, whichever side of it the old subscription's events land", async () => {
    const subscription = buildSubscription({ orgId });
    const startDate = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    const { migration, scheduled } = await scheduleMigration(
      subscription,
      startDate,
    );
    const startSeconds = Math.floor(startDate.getTime() / 1000);
    const cancelling: Stripe.Subscription = {
      ...subscription,
      cancel_at_period_end: true,
      cancel_at: startSeconds,
    };
    const ended: Stripe.Subscription = {
      ...cancelling,
      status: "canceled",
      ended_at: startSeconds,
    };

    // The subscription ends at the start, before CHB's event switches the org.
    await handleSubscriptionChanged(ended, "deleted");
    expect(await readOrg()).toEqual(scheduled);

    // CHB's event switched the org first; the subscription's events follow.
    const switched = await switchOrg(migration);
    await handleSubscriptionChanged(cancelling, "updated");
    await handleSubscriptionChanged(ended, "deleted");
    expect(await readOrg()).toEqual(switched);

    expect(mocks.traceException).not.toHaveBeenCalled();
  });

  it("raises an error when the old subscription stops ending at the migration's start", async () => {
    const subscription = buildSubscription({ orgId });
    const startDate = new Date(Math.floor(Date.now() / 1000) * 1000 + 60_000);
    const { migration } = await scheduleMigration(subscription, startDate);
    // E.g. renewed in the Stripe customer portal: no cancellation left.
    const live: Stripe.Subscription = {
      ...subscription,
      cancel_at_period_end: false,
      cancel_at: null,
    };

    await handleSubscriptionChanged(live, "updated");
    expect(mocks.traceException).toHaveBeenCalledTimes(1);

    const switched = await switchOrg(migration);
    await handleSubscriptionChanged(live, "updated");
    expect(mocks.traceException).toHaveBeenCalledTimes(2);
    expect(await readOrg()).toEqual(switched);
  });
});

describe("stripeWebhookHandler org lookup miss severity", () => {
  beforeEach(() => {
    mocks.traceException.mockClear();
    // No checkout session, which is the shape a subscription created in the
    // Stripe dashboard rather than through our pricing page leaves behind.
    mocks.listCheckoutSessions.mockReset();
    mocks.listCheckoutSessions.mockResolvedValue({ data: [] });
  });

  it("does not mark the span as an error when the subscription carries no region marker", async () => {
    const subscription = buildSubscription({ orgId: v4() });
    subscription.metadata = {};

    await handleSubscriptionChanged(subscription, "updated");

    expect(mocks.traceException).not.toHaveBeenCalled();
  });

  it("does not mark the span as an error when the org row is already gone on subscription.deleted", async () => {
    // Metadata names this region, but the org row is gone: organization
    // deletion cancels the subscription and then deletes the row, so Stripe
    // delivers customer.subscription.deleted after the row is already gone.
    const subscription = buildSubscription({ orgId: v4() });

    await handleSubscriptionChanged(subscription, "deleted");

    expect(mocks.traceException).not.toHaveBeenCalled();
  });

  it("marks the span as an error once when the owning region cannot resolve the org on subscription.updated", async () => {
    const subscription = buildSubscription({ orgId: v4() });

    await handleSubscriptionChanged(subscription, "updated");

    expect(mocks.traceException).toHaveBeenCalledTimes(1);
  });
});
