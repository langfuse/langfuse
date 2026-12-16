import { render } from "@react-email/render";
import { z } from "zod";
import { createMailTransport } from "../transport";
import { CloudIngestionLimitWarningEmailTemplate } from "./CloudIngestionLimitWarningEmailTemplate";
import { logger } from "../../../logger";

export interface CloudIngestionLimitWarningEmailProps {
  env: Partial<
    Record<
      | "EMAIL_FROM_ADDRESS"
      | "SMTP_CONNECTION_URL"
      | "NEXTAUTH_URL"
      | "CLOUD_CRM_EMAIL",
      string | undefined
    >
  >;
  organizationName: string;
  currentUsage: number;
  limit: number;
  billingUrl: string;
  receiverEmail: string;
  resetDate: string;
}

export const sendCloudIngestionLimitWarningEmail = async ({
  env,
  organizationName,
  currentUsage,
  limit,
  billingUrl,
  receiverEmail,
  resetDate,
}: CloudIngestionLimitWarningEmailProps) => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.error(
      "Missing environment variables for sending monthly ingestion limit warning email.",
    );
    return;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);
    const usagePercent = Math.round((currentUsage / limit) * 100);
    const emailSubject = `Langfuse: ${organizationName} reached ${usagePercent}% of its monthly ingestion limit`;
    const emailHtml = await render(
      CloudIngestionLimitWarningEmailTemplate({
        organizationName,
        currentUsage,
        limit,
        billingUrl,
        receiverEmail,
        resetDate,
      }),
    );

    const mailOptions: Record<string, unknown> = {
      to: receiverEmail,
      from: {
        address: env.EMAIL_FROM_ADDRESS,
        name: "Langfuse",
      },
      replyTo: "support@langfuse.com",
      subject: emailSubject,
      html: emailHtml,
    };

    if (env.CLOUD_CRM_EMAIL) {
      const validationResult = z.email().safeParse(env.CLOUD_CRM_EMAIL);
      if (validationResult.success) {
        mailOptions.bcc = validationResult.data;
      } else {
        logger.warn(
          `Invalid CLOUD_CRM_EMAIL format: ${env.CLOUD_CRM_EMAIL}. Skipping BCC.`,
        );
      }
    }

    await mailer.sendMail(mailOptions);
  } catch (error) {
    logger.error("Failed to send monthly ingestion limit warning email", error);
    throw error;
  }
};
