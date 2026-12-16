import * as z from "zod";
import {
  CancellationFeedbackSchema,
  CancellationReasonPlacementSchema,
} from "@/src/ee/features/billing/utils/cancellationReasons";
import { recordCancellationSurvey } from "@/src/ee/features/billing/server/cancellationSurvey";
import {
  captureBillingEvent,
  planChangeDirection,
  planOfProduct,
} from "@/src/ee/features/billing/server/billingEvents";

import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";

import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedOrganizationProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  getBillableUnitCountsByProjectAndBucket,
  getBillingCycleEnd,
  getBillingCycleStart,
  invalidateCachedOrgApiKeys,
  logger,
} from "@langfuse/shared/src/server";
import {
  type BillingProvider,
  type Plan,
  hasPaidBillingState,
  LangfuseNotFoundError,
  parseDbOrg,
} from "@langfuse/shared";
import {
  resolveBillingProvider,
  resolveBillingService,
  type CloudBillingService,
} from "./resolveBillingService";
import { redeemEnterpriseTrial } from "./enterpriseTrial";
import { isCloudBillingEnabled } from "../utils/isCloudBillingEnabled";
import { env } from "@/src/env.mjs";
import { CouponCodeSchema } from "../utils/coupons";
import { assertCouponRedemptionRateLimit } from "./coupons/couponRateLimit";
import { buildCouponRedemptionPayload } from "./coupons/couponRedemption";
import {
  PLAN_PICKER_SOURCES,
  type PlanPickerEntry,
} from "@/src/ee/features/billing/utils/planDialogLink";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { type LockId } from "@/src/features/plan-locks/types";

/** How the plan picker was reached. Both fields are checked against the known values, since they come from the browser. */
const PlanPickerEntrySchema = z.object({
  source: z.enum(PLAN_PICKER_SOURCES),
  lockId: z.enum(Object.keys(locks) as [LockId, ...LockId[]]).nullable(),
});

const entryOf = (entry: PlanPickerEntry | undefined) => ({
  source: entry?.source ?? null,
  lockId: entry?.lockId ?? null,
});

const PROVIDER_LABEL: Record<BillingProvider, string> = {
  stripe: "Stripe",
  clickhouse: "ClickHouse Billing",
};

/** Who acted and on which organization, for a billing event. */
const billingEventContext = (
  ctx: {
    session: {
      user: { id: string; organizations: { id: string; plan: Plan }[] };
    };
  },
  orgId: string,
  billingProvider: BillingProvider,
) => ({
  userId: ctx.session.user.id,
  organizationId: orgId,
  plan:
    ctx.session.user.organizations.find((org) => org.id === orgId)?.plan ??
    null,
  billingProvider,
});

/**
 * Names the provider that actually failed. Both procedures below can dispatch
 * to either provider, so a hardcoded "Stripe error:" would point on-call at
 * the wrong system for a CHB REST failure.
 */
const billingErrorMessage = (
  billingProvider: BillingProvider,
  error: unknown,
) => {
  const label = PROVIDER_LABEL[billingProvider];
  return `${label} error: ${error instanceof Error ? error.message : `Unknown ${label} error`}`;
};

/** Stores the reason for a cancel that already went through; a failed lookup or write is logged, never thrown. */
const storeCancellationFeedback = async ({
  service,
  survey,
}: {
  service: CloudBillingService;
  survey: Omit<Parameters<typeof recordCancellationSurvey>[0], "periodEnd">;
}) => {
  const periodEnd = await service
    .getSubscriptionInfo(survey.orgId)
    .then(({ billingPeriod }) =>
      billingPeriod ? new Date(billingPeriod.end) : null,
    )
    .catch(() => null);
  try {
    await recordCancellationSurvey({ ...survey, periodEnd });
  } catch (error) {
    logger.error("cloudBilling.cancel: cancellation survey not stored", {
      orgId: survey.orgId,
      // Name only: a Prisma error message can carry the note's text.
      errorName: error instanceof Error ? error.name : "unknown",
    });
  }
};

const getLiveCurrentCycleUsage = async ({
  projectIds,
  parsedOrg,
  fallbackUsage,
  now,
}: {
  projectIds: string[];
  parsedOrg: ReturnType<typeof parseDbOrg>;
  fallbackUsage: number | null;
  now: Date;
}): Promise<number> => {
  const cycleStart = getBillingCycleStart(parsedOrg, now);
  const cycleEnd = getBillingCycleEnd(parsedOrg, now);
  const end = new Date(Math.min(now.getTime(), cycleEnd.getTime()));
  if (projectIds.length === 0 || cycleStart >= end) {
    return fallbackUsage ?? 0;
  }

  try {
    const counts = await getBillableUnitCountsByProjectAndBucket({
      projectIds,
      from: cycleStart,
      to: end,
      granularity: "day",
    });
    return counts.reduce((sum, row) => sum + row.count, 0);
  } catch (error) {
    logger.warn(
      "Failed to query live billable-unit usage for monthly cap; falling back to cached cycle usage",
      { orgId: parsedOrg.id, error },
    );
    return fallbackUsage ?? 0;
  }
};

export const cloudBillingRouter = createTRPCRouter({
  getSubscriptionInfo: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        opId: z.string().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      // Return null for non-cloud environments to avoid 500 errors
      if (!isCloudBillingEnabled()) {
        logger.info(
          "cloudBilling.getSubscriptionInfo called in non-cloud environment, returning null",
          { orgId: input.orgId },
        );
        return {
          cancellation: null,
          scheduledChange: null,
          billingPeriod: null,
          hasValidPaymentMethod: false,
          billingProvider: "stripe" as const,
        };
      }

      const { billingProvider, service } = await resolveBillingService(
        ctx,
        input.orgId,
      );
      const res = await service.getSubscriptionInfo(input.orgId);
      return { ...res, billingProvider };
    }),
  createStripeCheckoutSession: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        stripeProductId: z.string(),
        opId: z.string().optional(),
        entry: PlanPickerEntrySchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const { billingProvider, service } = await resolveBillingService(
        ctx,
        input.orgId,
      );

      // opId is forwarded: the CHB path keys its checkout request on it, so
      // dropping it would send a concurrent retry to CHB with no idempotency
      // key and orphan a CH organization. Stripe stays byte-identical because
      // its createCheckoutSession ignores the argument.
      const url = await service.createCheckoutSession(
        input.orgId,
        input.stripeProductId,
        input.opId,
      );

      auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "organization",
        resourceId: input.orgId,
        action: "BillingService.createStripeCheckoutSession",
      });
      captureBillingEvent(
        billingEventContext(ctx, input.orgId, billingProvider),
        "billing:checkout_started",
        {
          targetPlan: planOfProduct(input.stripeProductId),
          ...entryOf(input.entry),
        },
      );

      return url;
    }),
  changeStripeSubscriptionProduct: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        stripeProductId: z.string(),
        opId: z.string().optional(),
        entry: PlanPickerEntrySchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const { billingProvider, service } = await resolveBillingService(
        ctx,
        input.orgId,
      );

      // opId is intentionally not forwarded: the Stripe path never received
      // it here, and §4.2 keeps Stripe behavior byte-identical.
      await service.changePlan(input.orgId, input.stripeProductId);

      const eventContext = billingEventContext(
        ctx,
        input.orgId,
        billingProvider,
      );
      const targetPlan = planOfProduct(input.stripeProductId);
      captureBillingEvent(eventContext, "billing:plan_change_requested", {
        targetPlan,
        direction: planChangeDirection(eventContext.plan, targetPlan),
        ...entryOf(input.entry),
      });
    }),
  cancelStripeSubscription: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        opId: z.string().optional(),
        feedback: CancellationFeedbackSchema.optional(),
        placement: CancellationReasonPlacementSchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const { billingProvider, service } = await resolveBillingService(
        ctx,
        input.orgId,
      );

      await service.cancel(input.orgId, input.opId, input.feedback);

      const eventContext = billingEventContext(
        ctx,
        input.orgId,
        billingProvider,
      );
      captureBillingEvent(eventContext, "billing:cancellation_scheduled", {
        reason: input.feedback?.reason ?? null,
        reasonPosition: input.placement?.reasonPosition ?? null,
        hasNote: Boolean(input.feedback?.note),
      });

      if (input.feedback) {
        await storeCancellationFeedback({
          service,
          survey: {
            prisma: ctx.prisma,
            orgId: input.orgId,
            user: ctx.session.user,
            feedback: input.feedback,
            placement: input.placement,
            plan: eventContext.plan,
            billingProvider,
          },
        });
      }

      return { ok: true } as const;
    }),
  reactivateStripeSubscription: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        opId: z.string().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const { billingProvider, service } = await resolveBillingService(
        ctx,
        input.orgId,
      );

      await service.reactivate(input.orgId, input.opId);

      captureBillingEvent(
        billingEventContext(ctx, input.orgId, billingProvider),
        "billing:cancellation_reverted",
        {},
      );

      return { ok: true } as const;
    }),
  clearPlanSwitchSchedule: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string(), opId: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const { billingProvider, service } = await resolveBillingService(
        ctx,
        input.orgId,
      );

      await service.clearPlanSwitchSchedule(input.orgId, input.opId);

      captureBillingEvent(
        billingEventContext(ctx, input.orgId, billingProvider),
        "billing:plan_change_reverted",
        {},
      );

      return { ok: true } as const;
    }),
  getStripeCustomerPortalUrl: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        opId: z.string().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (!isCloudBillingEnabled()) {
        logger.info(
          "cloudBilling.getStripeCustomerPortalUrl called in non-cloud environment, returning null",
          { orgId: input.orgId },
        );
        return null;
      }

      // Resolved outside the try so the catch can label the failure with the
      // provider that actually failed. `ChbApiError` extends `Error`, not
      // `TRPCError`, so a CHB REST failure reaches the wrapper below.
      let billingProvider: BillingProvider = "stripe";
      try {
        const resolved = await resolveBillingService(ctx, input.orgId);
        billingProvider = resolved.billingProvider;
        return await resolved.service.getCustomerPortalUrl(input.orgId);
      } catch (error) {
        logger.error("cloudBilling.getStripeCustomerPortalUrl:error", {
          orgId: input.orgId,
          billingProvider,
          error,
        });
        if (error instanceof TRPCError) {
          throw error;
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: billingErrorMessage(billingProvider, error),
          cause: error as Error,
        });
      }
    }),
  getInvoices: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        limit: z.number().int().min(1).max(100).default(10),
        startingAfter: z.string().optional(),
        endingBefore: z.string().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (!isCloudBillingEnabled()) {
        logger.info(
          "cloudBilling.getInvoices called in non-cloud environment, returning empty",
          { orgId: input.orgId },
        );
        return { invoices: [], hasMore: false, cursors: {} };
      }

      let billingProvider: BillingProvider = "stripe";
      try {
        const resolved = await resolveBillingService(ctx, input.orgId);
        billingProvider = resolved.billingProvider;
        return await resolved.service.getInvoices(input.orgId, {
          limit: input.limit,
          startingAfter: input.startingAfter,
          endingBefore: input.endingBefore,
        });
      } catch (error) {
        logger.error("cloudBilling.getInvoices:error", {
          orgId: input.orgId,
          billingProvider,
          error,
        });
        if (error instanceof TRPCError) {
          throw error;
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: billingErrorMessage(billingProvider, error),
          cause: error as Error,
        });
      }
    }),
  getUsage: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        opId: z.string().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      // Return null for non-cloud environments to avoid 500 errors
      if (!isCloudBillingEnabled()) {
        logger.info(
          "cloudBilling.getUsage called in non-cloud environment, returning null",
          { orgId: input.orgId },
        );
        return null;
      }

      const { service } = await resolveBillingService(ctx, input.orgId);

      return await service.getUsage(input.orgId);
    }),
  applyPromotionCode: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        code: z.string().min(1),
        opId: z.string().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const { service } = await resolveBillingService(ctx, input.orgId);

      const result = await service.applyPromotionCode(
        input.orgId,
        input.code,
        input.opId,
      );

      return result;
    }),
  /**
   * Checks that the org can receive credits and returns the values the client
   * submits to ClickHouse's credit-request form, which grants the program's
   * credits to the org's ClickHouse organization. Only the program and code
   * come from the client; the submitter email and ClickHouse organization id
   * are inferred server-side.
   */
  /** The provider checkout uses, without calling either billing API. */
  getBillingProvider: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (!isCloudBillingEnabled()) return "stripe" as const;

      const org = await ctx.prisma.organization.findUnique({
        where: { id: input.orgId },
      });
      if (!org) throw new LangfuseNotFoundError("Organization not found");

      return resolveBillingProvider(parseDbOrg(org));
    }),
  /**
   * Checks the org and the code, and returns what the browser submits to the
   * credit-request form. Returns null for a code that is not configured.
   */
  prepareCouponRedemption: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        couponCode: CouponCodeSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Cloud billing is not available in this environment. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const org = await ctx.prisma.organization.findUnique({
        where: { id: input.orgId },
      });
      if (!org) throw new LangfuseNotFoundError("Organization not found");
      const parsedOrg = parseDbOrg(org);

      // Every attempt counts, so a code cannot be found by trying many.
      await assertCouponRedemptionRateLimit(parsedOrg);

      const payload = buildCouponRedemptionPayload({
        org: parsedOrg,
        submitterEmail: ctx.session.user.email,
        couponCode: input.couponCode,
        couponCodes: env.LANGFUSE_CLOUD_COUPON_CODES,
      });
      if (!payload) {
        logger.info(
          "cloudBilling.prepareCouponRedemption: unknown coupon code",
          { orgId: input.orgId },
        );
        return null;
      }

      // Awaited, so every code that reaches the credit-request form has an
      // audit record, and a failed write fails this request only.
      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "organization",
        resourceId: input.orgId,
        action: "BillingService.prepareCouponRedemption",
        after: { program: payload.program },
      });

      return payload;
    }),
  // Untraced: the input carries a coupon code that unlocks trials for any org.
  redeemEnterpriseTrial: protectedOrganizationProcedureWithoutTracing
    .input(
      z.object({
        orgId: z.string(),
        code: z.string().min(1).max(256),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (!isCloudBillingEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Enterprise trials are only available on Langfuse Cloud. This feature requires NEXT_PUBLIC_LANGFUSE_CLOUD_REGION to be configured.",
        });
      }

      const enterpriseTrial = await redeemEnterpriseTrial({
        orgId: input.orgId,
        code: input.code,
        coupons: env.LANGFUSE_ENTERPRISE_TRIAL_COUPON_CODES,
      });

      auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "organization",
        resourceId: input.orgId,
        action: "redeemEnterpriseTrial",
        after: enterpriseTrial,
      });

      return enterpriseTrial;
    }),
  getMonthlyIngestionLimit: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (
        !isCloudBillingEnabled() ||
        env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED !== "true"
      ) {
        return null;
      }

      const org = await ctx.prisma.organization.findUnique({
        where: { id: input.orgId },
        include: {
          projects: {
            where: { deletedAt: null },
            select: { id: true },
          },
        },
      });
      if (!org) {
        throw new LangfuseNotFoundError("Organization not found");
      }

      const now = new Date();
      const parsedOrg = parseDbOrg(org);
      const resetDate = getBillingCycleEnd(parsedOrg, now);
      const currentCycleUsage = await getLiveCurrentCycleUsage({
        projectIds: (org.projects ?? []).map((p) => p.id),
        parsedOrg,
        fallbackUsage: org.cloudCurrentCycleUsage,
        now,
      });

      return {
        monthlyIngestionLimit: org.cloudMonthlyIngestionLimit,
        monthlyIngestionLimitState: org.cloudMonthlyIngestionLimitState as
          | "WARNING"
          | "BLOCKED"
          | null,
        currentCycleUsage,
        billingCycleResetDate: resetDate.toISOString(),
        canSetLimit: hasPaidBillingState(parsedOrg),
      };
    }),
  setMonthlyIngestionLimit: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        monthlyIngestionLimit: z
          .number()
          .int()
          .positive()
          .max(2_147_483_647)
          .nullable(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (
        !isCloudBillingEnabled() ||
        env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED !== "true"
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Monthly ingestion caps are not enabled.",
        });
      }

      const org = await ctx.prisma.organization.findUnique({
        where: { id: input.orgId },
        include: {
          projects: {
            where: { deletedAt: null },
            select: { id: true },
          },
        },
      });
      if (!org) {
        throw new LangfuseNotFoundError("Organization not found");
      }

      const parsedOrg = parseDbOrg(org);

      if (!hasPaidBillingState(parsedOrg)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Monthly ingestion limits are only available on paid plans.",
        });
      }

      const now = new Date();
      const currentUsage = await getLiveCurrentCycleUsage({
        projectIds: (org.projects ?? []).map((p) => p.id),
        parsedOrg,
        fallbackUsage: org.cloudCurrentCycleUsage,
        now,
      });
      const previousState = org.cloudMonthlyIngestionLimitState;

      let nextState: "WARNING" | "BLOCKED" | null = null;
      if (input.monthlyIngestionLimit !== null) {
        if (currentUsage >= input.monthlyIngestionLimit) {
          nextState = "BLOCKED";
        } else if (currentUsage >= input.monthlyIngestionLimit * 0.8) {
          nextState = "WARNING";
        }
      }

      const after = await ctx.prisma.organization.update({
        where: { id: input.orgId },
        data: {
          cloudMonthlyIngestionLimit: input.monthlyIngestionLimit,
          cloudMonthlyIngestionLimitState: nextState,
          cloudCurrentCycleUsage: currentUsage,
        },
        select: {
          cloudMonthlyIngestionLimit: true,
          cloudMonthlyIngestionLimitState: true,
          cloudCurrentCycleUsage: true,
        },
      });

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "organization",
        resourceId: input.orgId,
        action: "update",
        before: {
          cloudMonthlyIngestionLimit: org.cloudMonthlyIngestionLimit,
          cloudMonthlyIngestionLimitState: previousState,
        },
        after: {
          cloudMonthlyIngestionLimit: after.cloudMonthlyIngestionLimit,
          cloudMonthlyIngestionLimitState:
            after.cloudMonthlyIngestionLimitState,
        },
      });

      const blockingStateChanged =
        (previousState === "BLOCKED") !== (nextState === "BLOCKED");
      if (blockingStateChanged) {
        await invalidateCachedOrgApiKeys(input.orgId);
      }

      const resetDate = getBillingCycleEnd(parsedOrg, now);

      return {
        monthlyIngestionLimit: after.cloudMonthlyIngestionLimit,
        monthlyIngestionLimitState: after.cloudMonthlyIngestionLimitState as
          | "WARNING"
          | "BLOCKED"
          | null,
        currentCycleUsage: currentUsage,
        billingCycleResetDate: resetDate.toISOString(),
      };
    }),
});
