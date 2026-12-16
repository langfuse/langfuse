import { render } from "@react-email/render";
import { createMailTransport } from "../transport";
import { getEmailAppBaseUrl } from "../getEmailAppBaseUrl";
import {
  CloudUsageSpikeAlertEmailTemplate,
  type CloudUsageSpikeAlertEmailData,
} from "./CloudUsageSpikeAlertEmailTemplate";
import { logger } from "../../../logger";

const SUPPORT_EMAIL = "support@langfuse.com";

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
  data: CloudUsageSpikeAlertEmailData;
  recipients: string[];
}

export const sendCloudUsageSpikeAlertEmail = async ({
  env,
  orgId,
  orgName,
  data,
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
    // TODO: replace with buildUsageBreakdownUrl from @langfuse/shared once the usage breakdown deep link merges.
    const usageByProjectUrl = `${billingUrl}#usage-by-project`;
    const emailSubject = `Langfuse usage spike · ${orgName} ingested ${Math.round(data.last24hUnits).toLocaleString("en-US")} units in 24 hours`;

    for (const recipient of recipients) {
      const emailHtml = await render(
        CloudUsageSpikeAlertEmailTemplate({
          ...data,
          billingUrl,
          usageByProjectUrl,
          receiverEmail: recipient,
          supportEmail: SUPPORT_EMAIL,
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
