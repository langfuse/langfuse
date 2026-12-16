import { render } from "@react-email/render";
import { createMailTransport } from "../transport";
import { getEmailAppBaseUrl } from "../getEmailAppBaseUrl";
import {
  CloudUsageSpikeAlertEmailTemplate,
  type UsageSpikeProjectContributor,
} from "./CloudUsageSpikeAlertEmailTemplate";
import { logger } from "../../../logger";

export interface SendCloudUsageSpikeAlertEmailProps {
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
  evaluatedDateUtc: string;
  lastDayUnits: number;
  baselineDailyAvg: number;
  baselineDays: number;
  spikeMultiple: number | null;
  topProjects: UsageSpikeProjectContributor[];
  recipients: string[];
}

export const sendCloudUsageSpikeAlertEmail = async ({
  env,
  orgId,
  orgName,
  evaluatedDateUtc,
  lastDayUnits,
  baselineDailyAvg,
  baselineDays,
  spikeMultiple,
  topProjects,
  recipients,
}: SendCloudUsageSpikeAlertEmailProps) => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    throw new Error(
      `Missing EMAIL_FROM_ADDRESS or SMTP_CONNECTION_URL for cloud usage spike alert email (org ${orgId})`,
    );
  }

  if (recipients.length === 0) {
    logger.warn(
      `No recipients found for cloud usage spike alert for org ${orgId}`,
    );
    return;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);
    const appBaseUrl = getEmailAppBaseUrl(env) ?? env.NEXTAUTH_URL ?? "";
    const billingUrl = `${appBaseUrl}/organization/${orgId}/settings/billing`;
    const multipleText =
      spikeMultiple !== null ? ` (${spikeMultiple.toFixed(1)}x avg)` : "";
    const emailSubject = `Langfuse Usage Spike · ${orgName} ingested ${Math.round(lastDayUnits).toLocaleString("en-US")} units on ${evaluatedDateUtc}${multipleText}`;

    for (const recipient of recipients) {
      const emailHtml = await render(
        CloudUsageSpikeAlertEmailTemplate({
          organizationName: orgName,
          evaluatedDateUtc,
          lastDayUnits,
          baselineDailyAvg,
          baselineDays,
          spikeMultiple,
          topProjects,
          billingUrl,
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
        `Sent cloud usage spike alert email to ${recipient} for org ${orgId}`,
      );
    }
  } catch (error) {
    logger.error(
      `Failed to send cloud usage spike alert email for org ${orgId}`,
      error,
    );
    throw error;
  }
};
