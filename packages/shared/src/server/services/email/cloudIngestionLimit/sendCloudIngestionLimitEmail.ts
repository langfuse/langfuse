import { render } from "@react-email/render";
import { z } from "zod";
import { createMailTransport } from "../transport";
import {
  CloudIngestionLimitEmailTemplate,
  type CloudIngestionLimitEmailVariant,
} from "./CloudIngestionLimitEmailTemplate";
import { logger } from "../../../logger";

export interface CloudIngestionLimitEmailProps {
  env: Partial<
    Record<
      | "EMAIL_FROM_ADDRESS"
      | "SMTP_CONNECTION_URL"
      | "NEXTAUTH_URL"
      | "CLOUD_CRM_EMAIL",
      string | undefined
    >
  >;
  variant: CloudIngestionLimitEmailVariant;
  organizationName: string;
  currentUsage: number;
  limit: number;
  billingUrl: string;
  usageByProjectUrl: string;
  receiverEmail: string;
  resetDate: string;
}

export const sendCloudIngestionLimitEmail = async ({
  env,
  variant,
  organizationName,
  currentUsage,
  limit,
  billingUrl,
  usageByProjectUrl,
  receiverEmail,
  resetDate,
}: CloudIngestionLimitEmailProps) => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.error(
      `Missing environment variables for sending monthly ingestion cap ${variant} email.`,
    );
    return;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);
    const pct = Math.round((currentUsage / limit) * 100);
    const subject =
      variant === "blocked"
        ? `Langfuse: Ingestion paused for ${organizationName} (monthly cap reached)`
        : `Langfuse: ${organizationName} reached ${pct}% of its monthly ingestion cap`;
    const html = await render(
      CloudIngestionLimitEmailTemplate({
        variant,
        organizationName,
        currentUsage,
        limit,
        billingUrl,
        usageByProjectUrl,
        receiverEmail,
        resetDate,
      }),
    );

    const bcc = env.CLOUD_CRM_EMAIL
      ? z.email().safeParse(env.CLOUD_CRM_EMAIL).data
      : undefined;

    await mailer.sendMail({
      to: receiverEmail,
      from: { address: env.EMAIL_FROM_ADDRESS, name: "Langfuse" },
      replyTo: "support@langfuse.com",
      subject,
      html,
      ...(bcc ? { bcc } : {}),
    });
  } catch (error) {
    logger.error(
      `Failed to send monthly ingestion cap ${variant} email`,
      error,
    );
    throw error;
  }
};
