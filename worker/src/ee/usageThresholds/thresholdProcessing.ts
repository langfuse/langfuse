import type { Organization } from "@prisma/client";
import Stripe from "stripe";
import { prisma } from "@langfuse/shared/src/db";
import {
  hasPaidBillingState,
  isEnterpriseTrialActive,
  type ParsedOrganization,
  Role,
} from "@langfuse/shared";
import {
  sendUsageThresholdWarningEmail,
  sendUsageThresholdSuspensionEmail,
  sendCloudIngestionLimitEmail,
  logger,
  recordIncrement,
  traceException,
  getBillingCycleEnd,
} from "@langfuse/shared/src/server";
import {
  ENTERPRISE_TRIAL_USAGE_POLICY,
  FREE_TIER_USAGE_POLICY,
  type UsageThresholdPolicy,
} from "./constants";
import { env } from "../../env";

/**
 * Get email addresses for OWNER and ADMIN members of an organization
 */
async function getOrgAdminEmails(orgId: string): Promise<string[]> {
  const adminMembers = await prisma.organizationMembership.findMany({
    where: {
      orgId,
      role: { in: [Role.ADMIN, Role.OWNER] },
    },
    include: {
      user: {
        select: { email: true },
      },
    },
  });

  return adminMembers
    .map((m) => m.user.email)
    .filter((email): email is string => !!email);
}

/**
 *
 * Sends usage notification to all OWNER/ADMIN users when a notification threshold is crossed
 *
 * @param org - Organization that crossed threshold
 * @param policy - Threshold policy of the org's plan
 * @param cumulativeUsage - Current cumulative usage for the billing cycle
 * @returns Object with emailSent and emailFailed flags
 */
async function sendThresholdNotificationEmail(
  org: Organization | ParsedOrganization,
  policy: UsageThresholdPolicy,
  cumulativeUsage: number,
  resetDate: Date,
): Promise<{ emailSent: boolean; emailFailed: boolean }> {
  let emailSent = false;
  let emailFailed = false;

  try {
    // Get admin/owner emails
    const adminEmails = await getOrgAdminEmails(org.id);

    if (adminEmails.length === 0) {
      logger.warn(
        `[FREE TIER USAGE THRESHOLDS] No admin/owner emails found for org ${org.id}`,
      );
      return { emailSent: false, emailFailed: false };
    }

    // Note: We assume that we run in a cloud environment, so the NEXTAUTH_URL must be set
    if (!env.NEXTAUTH_URL) {
      logger.error(
        `[FREE TIER USAGE THRESHOLDS] NEXTAUTH_URL is not set, cannot send usage notification email for org ${org.id}`,
      );
      traceException(
        `[FREE TIER USAGE THRESHOLDS] NEXTAUTH_URL is not set, cannot send usage notification email for org ${org.id}`,
      );
      return { emailSent: false, emailFailed: false };
    }

    // Generate billing URL
    const billingUrl = `${env.NEXTAUTH_URL}/organization/${org.id}/settings/billing`;

    // Send email to each admin/owner
    const emailResults = await Promise.allSettled(
      adminEmails.map(async (email) => {
        await sendUsageThresholdWarningEmail({
          env,
          organizationName: org.name,
          currentUsage: cumulativeUsage,
          limit: policy.limit,
          billingUrl,
          receiverEmail: email,
          resetDate: resetDate.toISOString(),
          plan: policy.plan,
        });

        logger.info(
          `[FREE TIER USAGE THRESHOLDS] Usage notification email sent to ${email} for org ${org.id}`,
        );
      }),
    );

    // Check if any emails succeeded or failed
    for (const result of emailResults) {
      if (result.status === "fulfilled") {
        emailSent = true;
      } else {
        emailFailed = true;
        logger.error(
          `[FREE TIER USAGE THRESHOLDS] Failed to send usage notification email for org ${org.id}`,
          result.reason,
        );
      }
    }

    // Record metrics once per org (not per recipient)
    if (emailSent) {
      recordIncrement(
        "langfuse.queue.usage_threshold_queue.warning_emails_sent",
        1,
        {
          unit: "emails",
        },
      );
    }
    if (emailFailed) {
      recordIncrement(
        "langfuse.queue.usage_threshold_queue.email_failures",
        1,
        {
          unit: "emails",
        },
      );
    }
  } catch (error) {
    logger.error(
      `[FREE TIER USAGE THRESHOLDS] Error sending threshold notification for org ${org.id}`,
      error,
    );
    emailFailed = true;
    recordIncrement("langfuse.queue.usage_threshold_queue.email_failures", 1, {
      unit: "emails",
    });
  }

  return { emailSent, emailFailed };
}

/**
 *
 * Sends ingestion suspended email to all OWNER/ADMIN users when the blocking threshold is crossed
 *
 * @param org - Organization that was blocked
 * @param policy - Threshold policy of the org's plan
 * @param cumulativeUsage - Current cumulative usage for the billing cycle
 * @returns Object with emailSent and emailFailed flags
 */
async function sendBlockingNotificationEmail(
  org: Organization | ParsedOrganization,
  policy: UsageThresholdPolicy,
  cumulativeUsage: number,
  resetDate: Date,
): Promise<{ emailSent: boolean; emailFailed: boolean }> {
  let emailSent = false;
  let emailFailed = false;

  try {
    // Get admin/owner emails
    const adminEmails = await getOrgAdminEmails(org.id);

    if (adminEmails.length === 0) {
      logger.warn(
        `[FREE TIER USAGE THRESHOLDS] No admin/owner emails found for org ${org.id}`,
      );
      return { emailSent: false, emailFailed: false };
    }

    // Note: We assume that we run in a cloud environment, so the NEXTAUTH_URL must be set
    if (!env.NEXTAUTH_URL) {
      logger.error(
        `[FREE TIER USAGE THRESHOLDS] NEXTAUTH_URL is not set, cannot send ingestion suspended email for org ${org.id}`,
      );
      traceException(
        `[FREE TIER USAGE THRESHOLDS] NEXTAUTH_URL is not set, cannot send ingestion suspended email for org ${org.id}`,
      );
      return { emailSent: false, emailFailed: false };
    }

    // Generate billing URL
    const billingUrl = `${env.NEXTAUTH_URL}/organization/${org.id}/settings/billing`;

    // Send email to each admin/owner
    const emailResults = await Promise.allSettled(
      adminEmails.map(async (email) => {
        await sendUsageThresholdSuspensionEmail({
          env,
          organizationName: org.name,
          currentUsage: cumulativeUsage,
          limit: policy.limit,
          billingUrl,
          receiverEmail: email,
          resetDate: resetDate.toISOString(),
          plan: policy.plan,
        });

        logger.info(
          `[FREE TIER USAGE THRESHOLDS] Ingestion suspended email sent to ${email} for org ${org.id}`,
        );
      }),
    );

    // Check if any emails succeeded or failed
    for (const result of emailResults) {
      if (result.status === "fulfilled") {
        emailSent = true;
      } else {
        emailFailed = true;
        logger.error(
          `[FREE TIER USAGE THRESHOLDS] Failed to send ingestion suspended email for org ${org.id}`,
          result.reason,
        );
      }
    }

    // Record metrics once per org (not per recipient)
    if (emailSent) {
      recordIncrement(
        "langfuse.queue.usage_threshold_queue.blocking_emails_sent",
        1,
        {
          unit: "emails",
        },
      );
    }
    if (emailFailed) {
      recordIncrement(
        "langfuse.queue.usage_threshold_queue.email_failures",
        1,
        {
          unit: "emails",
        },
      );
    }
  } catch (error) {
    logger.error(
      `[FREE TIER USAGE THRESHOLDS] Error sending blocking notification for org ${org.id}`,
      error,
    );
    emailFailed = true;
    recordIncrement("langfuse.queue.usage_threshold_queue.email_failures", 1, {
      unit: "emails",
    });
  }

  return { emailSent, emailFailed };
}

const MONTHLY_INGESTION_LIMIT_WARNING_RATIO = 0.8;

async function getStripeBillingEmail(
  org: Organization | ParsedOrganization,
): Promise<string | null> {
  if (!env.STRIPE_SECRET_KEY) return null;
  const cloudConfig =
    org.cloudConfig && typeof org.cloudConfig === "object"
      ? (org.cloudConfig as {
          stripe?: { customerId?: string | null } | null;
          clickhouse?: { stripeCustomerId?: string | null } | null;
        })
      : null;
  const customerId =
    cloudConfig?.stripe?.customerId ??
    cloudConfig?.clickhouse?.stripeCustomerId;
  if (!customerId) return null;
  try {
    const stripe = new Stripe(env.STRIPE_SECRET_KEY);
    const customer = await stripe.customers.retrieve(customerId);
    if ("deleted" in customer && customer.deleted) return null;
    return customer.email ?? null;
  } catch (error) {
    logger.warn(
      `[MONTHLY INGESTION LIMIT] Failed to fetch Stripe billing email for org ${org.id}`,
      error,
    );
    return null;
  }
}

async function sendMonthlyIngestionLimitEmail(
  org: Organization | ParsedOrganization,
  variant: "warning" | "blocked",
  limit: number,
  cumulativeUsage: number,
  resetDate: Date,
): Promise<{ emailSent: boolean; emailFailed: boolean }> {
  let emailSent = false;
  let emailFailed = false;

  try {
    const [adminEmails, billingEmail] = await Promise.all([
      getOrgAdminEmails(org.id),
      getStripeBillingEmail(org),
    ]);
    const recipients = Array.from(
      new Set(billingEmail ? [...adminEmails, billingEmail] : adminEmails),
    );

    if (recipients.length === 0) {
      logger.warn(
        `[MONTHLY INGESTION LIMIT] No admin/owner or billing emails found for org ${org.id}`,
      );
      return { emailSent: false, emailFailed: false };
    }

    if (!env.NEXTAUTH_URL) {
      logger.error(
        `[MONTHLY INGESTION LIMIT] NEXTAUTH_URL is not set, cannot send ${variant} email for org ${org.id}`,
      );
      traceException(
        `[MONTHLY INGESTION LIMIT] NEXTAUTH_URL is not set, cannot send ${variant} email for org ${org.id}`,
      );
      return { emailSent: false, emailFailed: false };
    }

    const billingUrl = `${env.NEXTAUTH_URL}/organization/${org.id}/settings/billing`;
    // TODO: switch to buildUsageBreakdownUrl from @langfuse/shared once #22312 merges.
    const usageByProjectUrl = `${env.NEXTAUTH_URL}/organization/${org.id}/settings/billing#usage-by-project`;

    const emailResults = await Promise.allSettled(
      recipients.map(async (email) => {
        await sendCloudIngestionLimitEmail({
          env,
          variant,
          organizationName: org.name,
          currentUsage: cumulativeUsage,
          limit,
          billingUrl,
          usageByProjectUrl,
          receiverEmail: email,
          resetDate: resetDate.toISOString(),
        });

        logger.info(
          `[MONTHLY INGESTION LIMIT] ${variant} email sent to ${email} for org ${org.id}`,
        );
      }),
    );

    for (const result of emailResults) {
      if (result.status === "fulfilled") {
        emailSent = true;
      } else {
        emailFailed = true;
        logger.error(
          `[MONTHLY INGESTION LIMIT] Failed to send ${variant} email for org ${org.id}`,
          result.reason,
        );
      }
    }

    if (emailSent) {
      recordIncrement(
        variant === "blocked"
          ? "langfuse.queue.usage_threshold_queue.paid_cap_blocking_emails_sent"
          : "langfuse.queue.usage_threshold_queue.paid_cap_warning_emails_sent",
        1,
        { unit: "emails" },
      );
    }
    if (emailFailed) {
      recordIncrement(
        "langfuse.queue.usage_threshold_queue.email_failures",
        1,
        { unit: "emails" },
      );
    }
  } catch (error) {
    logger.error(
      `[MONTHLY INGESTION LIMIT] Error sending ${variant} email for org ${org.id}`,
      error,
    );
    emailFailed = true;
    recordIncrement("langfuse.queue.usage_threshold_queue.email_failures", 1, {
      unit: "emails",
    });
  }

  return { emailSent, emailFailed };
}

/**
 * Data needed to update an organization's usage tracking fields
 */
export type OrgUpdateData = {
  orgId: string;
  cloudCurrentCycleUsage: number;
  cloudBillingCycleUpdatedAt: Date;
  cloudFreeTierUsageThresholdState: string | null;
  cloudMonthlyIngestionLimitState: string | null;
  expectedCloudMonthlyIngestionLimit?: number | null;
  shouldInvalidateCache: boolean; // For API key cache invalidation
};

/**
 * Action taken during threshold processing
 */
export type ThresholdProcessingResult = {
  actionTaken:
    | "BLOCKED"
    | "WARNING"
    | "PAID_PLAN"
    | "ENFORCEMENT_DISABLED"
    | "NONE";
  emailSent: boolean;
  emailFailed: boolean;
  updateData: OrgUpdateData; // Update data to be executed in bulk
};

/**
 * Process threshold crossings for an organization
 *
 * Called from usage aggregation engine when we reach an org's billing cycle start.
 * Detects threshold crossings since last check and triggers appropriate actions.
 *
 * Key Rules:
 * - Orgs on an active enterprise trial use the trial's thresholds, all other
 *   unpaid orgs the free-tier ones
 * - Only ONE email per org per job run
 * - Blocking email takes precedence over notification emails
 * - If blocking threshold crossed: send blocking email AND block org
 * - Otherwise: send highest crossed notification email
 * - Idempotent: safe to call multiple times with same usage
 *
 * @param org - Full organization object (already fetched in aggregation setup)
 * @param cumulativeUsage - Total usage for the billing cycle
 * @returns ThresholdProcessingResult with action taken and email status
 */
export async function processThresholds(
  org: ParsedOrganization,
  cumulativeUsage: number,
): Promise<ThresholdProcessingResult> {
  // 1. Paid plans: clear any free-tier threshold state and evaluate opt-in monthly ingestion cap
  // This includes Stripe subscriptions, manual plan overrides, and CHB bundles
  if (hasPaidBillingState(org)) {
    const freeTierUnblocked =
      org.cloudFreeTierUsageThresholdState === "BLOCKED";
    const cap = org.cloudMonthlyIngestionLimit;
    const previousCapState = org.cloudMonthlyIngestionLimitState;
    const capFeatureEnabled =
      env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED === "true";

    let currentCapState: "WARNING" | "BLOCKED" | null = null;
    if (capFeatureEnabled && cap !== null && cap > 0) {
      if (cumulativeUsage >= cap) {
        currentCapState = "BLOCKED";
      } else if (
        cumulativeUsage >=
        cap * MONTHLY_INGESTION_LIMIT_WARNING_RATIO
      ) {
        currentCapState = "WARNING";
      }
    }

    let emailSent = false;
    let emailFailed = false;
    let transitionVariant: "warning" | "blocked" | null = null;
    if (capFeatureEnabled && cap !== null && cap > 0) {
      if (previousCapState !== "BLOCKED" && currentCapState === "BLOCKED") {
        transitionVariant = "blocked";
      } else if (previousCapState === null && currentCapState === "WARNING") {
        transitionVariant = "warning";
      }
    }

    if (transitionVariant && cap !== null) {
      const updated = await prisma.organization.updateMany({
        where: { id: org.id, cloudMonthlyIngestionLimit: cap },
        data: { cloudMonthlyIngestionLimitState: currentCapState },
      });
      if (updated.count > 0) {
        const resetDate = getBillingCycleEnd(org, new Date());
        recordIncrement(
          transitionVariant === "blocked"
            ? "langfuse.queue.usage_threshold_queue.paid_cap_blocked_orgs_total"
            : "langfuse.queue.usage_threshold_queue.paid_cap_warning_orgs_total",
          1,
          { unit: "organizations" },
        );
        const emailResult = await sendMonthlyIngestionLimitEmail(
          org,
          transitionVariant,
          cap,
          cumulativeUsage,
          resetDate,
        );
        emailSent = emailResult.emailSent;
        emailFailed = emailResult.emailFailed;
      }
    }

    const capBlockingStateChanged =
      (previousCapState === "BLOCKED") !== (currentCapState === "BLOCKED");
    const shouldInvalidateCache = freeTierUnblocked || capBlockingStateChanged;

    if (freeTierUnblocked) {
      logger.info(
        `[FREE TIER USAGE THRESHOLDS] Org ${org.id} moved to paid plan, was previously blocked, will invalidate API key cache`,
      );
    }
    if (capBlockingStateChanged) {
      logger.info(
        `[MONTHLY INGESTION LIMIT] Blocking state changed (${previousCapState ?? "null"} -> ${currentCapState ?? "null"}) for org ${org.id}, will invalidate API key cache`,
      );
    }

    const updateData: OrgUpdateData = {
      orgId: org.id,
      cloudCurrentCycleUsage: cumulativeUsage,
      cloudBillingCycleUpdatedAt: new Date(),
      cloudFreeTierUsageThresholdState: null,
      cloudMonthlyIngestionLimitState: currentCapState,
      expectedCloudMonthlyIngestionLimit: cap,
      shouldInvalidateCache,
    };

    return {
      actionTaken: "PAID_PLAN",
      emailSent,
      emailFailed,
      updateData,
    };
  }

  // 2. Check if enforcement is enabled (only for free tier orgs)
  if (env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED !== "true") {
    // Always track usage even when enforcement is disabled
    const updateData: OrgUpdateData = {
      orgId: org.id,
      cloudCurrentCycleUsage: cumulativeUsage,
      cloudBillingCycleUpdatedAt: new Date(),
      cloudFreeTierUsageThresholdState: null,
      cloudMonthlyIngestionLimitState: null,
      shouldInvalidateCache: org.cloudMonthlyIngestionLimitState === "BLOCKED",
    };

    return {
      actionTaken: "ENFORCEMENT_DISABLED",
      emailSent: false,
      emailFailed: false,
      updateData,
    };
  }

  // 3. Get previous state and the thresholds of the org's plan
  const previousState = org.cloudFreeTierUsageThresholdState;
  const policy = isEnterpriseTrialActive(org.cloudConfig)
    ? ENTERPRISE_TRIAL_USAGE_POLICY
    : FREE_TIER_USAGE_POLICY;

  // 4. Determine current state based on cumulative usage (state-based, not transition-based)
  // This makes the system idempotent and self-healing
  let currentState: string | null = null;

  if (cumulativeUsage >= policy.blockingThreshold) {
    currentState = "BLOCKED";
  } else if (cumulativeUsage >= policy.notificationThresholds[0]) {
    // Above any notification threshold
    currentState = "WARNING";
  } else {
    currentState = null;
  }

  // 5. Determine if we should send email (only on state transitions)
  let emailSent = false;
  let emailFailed = false;

  // Check for state transition
  const stateTransitioned = previousState !== currentState;

  // Calculate reset date for emails
  const resetDate = getBillingCycleEnd(org, new Date());

  if (stateTransitioned && currentState === "BLOCKED") {
    // Transitioning to BLOCKED state - send blocking email
    recordIncrement(
      "langfuse.queue.usage_threshold_queue.blocked_orgs_total",
      1,
      {
        unit: "organizations",
      },
    );
    const emailResult = await sendBlockingNotificationEmail(
      org,
      policy,
      cumulativeUsage,
      resetDate,
    );
    emailSent = emailResult.emailSent;
    emailFailed = emailResult.emailFailed;
  } else if (stateTransitioned && currentState === "WARNING") {
    // Transitioning to WARNING state - send warning email
    recordIncrement(
      "langfuse.queue.usage_threshold_queue.warning_orgs_total",
      1,
      {
        unit: "organizations",
      },
    );
    const emailResult = await sendThresholdNotificationEmail(
      org,
      policy,
      cumulativeUsage,
      resetDate,
    );
    emailSent = emailResult.emailSent;
    emailFailed = emailResult.emailFailed;
  }

  // 6. Determine if API key cache should be invalidated
  const blockingStateChanged =
    (previousState === "BLOCKED" && currentState !== "BLOCKED") ||
    (previousState !== "BLOCKED" && currentState === "BLOCKED");

  if (blockingStateChanged) {
    logger.info(
      `[FREE TIER USAGE THRESHOLDS] Blocking state changed for org ${org.id}, will invalidate API key cache`,
    );
  }

  // 7. Build update data (to be executed in bulk)
  const updateData: OrgUpdateData = {
    orgId: org.id,
    cloudCurrentCycleUsage: cumulativeUsage,
    cloudBillingCycleUpdatedAt: new Date(), // Stored as UTC in timestamptz column
    cloudFreeTierUsageThresholdState: currentState,
    cloudMonthlyIngestionLimitState: null,
    shouldInvalidateCache:
      blockingStateChanged || org.cloudMonthlyIngestionLimitState === "BLOCKED",
  };

  // 8. Return result for metrics tracking
  const actionTaken = (() => {
    if (currentState === "BLOCKED") {
      return "BLOCKED";
    }
    if (currentState === "WARNING") {
      return "WARNING";
    }
    return "NONE";
  })();
  return {
    actionTaken,
    emailSent,
    emailFailed,
    updateData,
  };
}
