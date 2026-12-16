import { render } from "@react-email/render";
import type { UsageThresholdAlertPeriod } from "@prisma/client";
import { createMailTransport } from "../transport";
import {
  UsageThresholdAlertEmailTemplate,
  type UsageThresholdProjectBreakdownItem,
} from "./UsageThresholdAlertEmailTemplate";
import { logger } from "../../../logger";

export interface UsageThresholdAlertEmailProps {
  env: Partial<
    Record<
      | "EMAIL_FROM_ADDRESS"
      | "SMTP_CONNECTION_URL"
      | "NEXTAUTH_URL"
      | "NEXT_PUBLIC_LANGFUSE_CLOUD_REGION",
      string | undefined
    >
  >;
  orgId: string;
  orgName: string;
  projectId?: string | null;
  projectName?: string;
  alertTitle: string;
  period: UsageThresholdAlertPeriod;
  periodStart: Date;
  currentUsage: number;
  threshold: number;
  detectedAtUtc?: string;
  projectBreakdown?: UsageThresholdProjectBreakdownItem[];
  recipients: string[];
}

export const sendUsageThresholdAlertEmail = async ({
  env,
  orgId,
  orgName,
  projectId,
  projectName,
  alertTitle,
  period,
  periodStart,
  currentUsage,
  threshold,
  detectedAtUtc,
  projectBreakdown,
  recipients,
}: UsageThresholdAlertEmailProps) => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.warn(
      "Missing environment variables for sending usage threshold alert email.",
    );
    return;
  }

  if (recipients.length === 0) {
    logger.warn(
      `No recipients found for usage threshold alert for org ${orgId}`,
    );
    return;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);

    const baseUrl = env.NEXTAUTH_URL ?? "";
    let settingsPath: string;
    if (projectId) {
      settingsPath = `/project/${projectId}/settings/notifications`;
    } else if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
      settingsPath = `/organization/${orgId}/settings/billing`;
    } else {
      settingsPath = `/organization/${orgId}/settings/usage`;
    }
    const settingsUrl = `${baseUrl}${settingsPath}`;

    const scopeLabel = projectName ? `${projectName} (${orgName})` : orgName;
    const periodLabel =
      period === "DAY" ? "Daily (UTC)" : "Current billing month";
    const periodStartUtc = periodStart.toISOString().slice(0, 10);
    const formattedThreshold = Math.round(threshold).toLocaleString("en-US");
    const emailSubject = `Langfuse Usage Alert · ${scopeLabel} reached ${formattedThreshold} billable units`;

    for (const recipient of recipients) {
      const emailHtml = await render(
        UsageThresholdAlertEmailTemplate({
          organizationName: orgName,
          projectName,
          alertTitle,
          periodLabel,
          periodStartUtc,
          currentUsage,
          threshold,
          settingsUrl,
          detectedAtUtc,
          projectBreakdown,
          receiverEmail: recipient,
        }),
      );

      await mailer.sendMail({
        to: recipient,
        from: {
          address: env.EMAIL_FROM_ADDRESS,
          name: "Langfuse",
        },
        subject: emailSubject,
        html: emailHtml,
      });

      logger.info(
        `Sent usage threshold alert email to ${recipient} for org ${orgId}`,
      );
    }

    logger.info(
      `Successfully sent usage threshold alert emails to ${recipients.length} recipients for org ${orgId}`,
    );
  } catch (error) {
    logger.error(
      `Failed to send usage threshold alert email for org ${orgId}`,
      error,
    );
    throw error;
  }
};
