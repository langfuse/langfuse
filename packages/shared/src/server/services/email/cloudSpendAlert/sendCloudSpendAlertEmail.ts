import { render } from "@react-email/render";
import { createMailTransport } from "../transport";
import {
  CloudSpendAlertEmailTemplate,
  type CloudSpendAlertProjectBreakdownItem,
} from "./CloudSpendAlertEmailTemplate";
import { logger } from "../../../logger";

export type { CloudSpendAlertProjectBreakdownItem };

export interface CloudSpendAlertEmailProps {
  env: Partial<
    Record<
      "EMAIL_FROM_ADDRESS" | "SMTP_CONNECTION_URL" | "NEXTAUTH_URL",
      string | undefined
    >
  >;
  orgId: string;
  orgName: string;
  alertTitle: string;
  alertType?: "SPEND" | "UNITS";
  currentSpend: number;
  threshold: number;
  periodLabel?: string;
  projectBreakdown?: CloudSpendAlertProjectBreakdownItem[];
  detectedAtUtc?: string;
  recipients: string[];
}

export const sendCloudSpendAlertEmail = async ({
  env,
  orgId,
  orgName,
  alertTitle,
  alertType = "SPEND",
  currentSpend,
  threshold,
  periodLabel,
  projectBreakdown,
  detectedAtUtc,
  recipients,
}: CloudSpendAlertEmailProps): Promise<boolean> => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.error(
      "Missing environment variables for sending cloud spend alert email.",
    );
    return false;
  }

  if (recipients.length === 0) {
    logger.warn(`No recipients found for cloud spend alert for org ${orgId}`);
    return false;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);

    const billingUrl = `${env.NEXTAUTH_URL}/organization/${orgId}/settings/billing`;
    // TODO: switch to buildUsageBreakdownUrl from @langfuse/shared once the usage breakdown page lands.
    const usageByProjectUrl = `${env.NEXTAUTH_URL}/organization/${orgId}/settings/billing#usage-by-project`;
    const emailSubject =
      alertType === "UNITS"
        ? `Langfuse Usage Alert · ${orgName} reached ${Math.round(threshold).toLocaleString("en-US")} billable units`
        : `Langfuse Spend Alert · ${orgName} reached $${threshold.toFixed(2)}`;

    // Send email to each recipient
    for (const recipient of recipients) {
      const emailHtml = await render(
        CloudSpendAlertEmailTemplate({
          organizationName: orgName,
          alertTitle,
          alertType,
          currentSpend,
          threshold,
          billingUrl,
          usageByProjectUrl,
          periodLabel,
          projectBreakdown,
          detectedAtUtc,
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
        `Sent cloud spend alert email to ${recipient} for org ${orgId}`,
      );
    }

    logger.info(
      `Successfully sent cloud spend alert emails to ${recipients.length} recipients for org ${orgId}`,
    );
    return true;
  } catch (error) {
    logger.error(
      `Failed to send cloud spend alert email for org ${orgId}`,
      error,
    );
    throw error;
  }
};
