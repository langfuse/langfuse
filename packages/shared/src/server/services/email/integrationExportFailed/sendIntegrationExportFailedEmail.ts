import { render } from "@react-email/render";
import { createMailTransport } from "../transport";
import { z } from "zod";
import { sanitizeEmailSubject } from "../../../../utils/zod";
import { logger } from "../../../logger";
import {
  IntegrationExportFailedEmailTemplate,
  type IntegrationExportFailedEmailCopy,
  type IntegrationExportSubjectKind,
} from "./IntegrationExportFailedEmailTemplate";

export type SendIntegrationExportFailedEmailParams = {
  env: Partial<
    Record<
      | "EMAIL_FROM_ADDRESS"
      | "SMTP_CONNECTION_URL"
      | "NEXTAUTH_URL"
      | "CLOUD_CRM_EMAIL",
      string | undefined
    >
  >;
  // Defaults to a project export.
  subjectKind?: IntegrationExportSubjectKind;
  // The name of the project or organization the export belongs to.
  subjectName: string;
  settingsUrl: string;
  receiverEmails: string[];
  // Set when the export was disabled rather than failing transiently; becomes
  // the email body.
  disabledMessage?: string;
};

export const sendIntegrationExportFailedEmail = async (
  copy: IntegrationExportFailedEmailCopy,
  {
    env,
    subjectKind,
    subjectName,
    settingsUrl,
    receiverEmails,
    disabledMessage,
  }: SendIntegrationExportFailedEmailParams,
) => {
  const disabled = disabledMessage !== undefined;
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.error(
      `Missing environment variables for sending ${copy.inlineLabel} export failed email.`,
    );
    return;
  }

  if (receiverEmails.length === 0) {
    return;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);
    const safeSubjectName = sanitizeEmailSubject(subjectName);
    const subject = disabled
      ? `${copy.subjectLabel} export disabled for "${safeSubjectName}" – action required`
      : `${copy.subjectLabel} export failed for "${safeSubjectName}"`;
    const html = await render(
      IntegrationExportFailedEmailTemplate({
        copy,
        subjectKind,
        subjectName: safeSubjectName,
        settingsUrl,
        disabledMessage,
      }),
    );

    const mailOptions: Record<string, unknown> = {
      to: receiverEmails,
      from: {
        address: env.EMAIL_FROM_ADDRESS,
        name: "Langfuse",
      },
      replyTo: "support@langfuse.com",
      subject,
      html,
    };

    if (env.CLOUD_CRM_EMAIL) {
      const emailSchema = z.email();
      const validationResult = emailSchema.safeParse(env.CLOUD_CRM_EMAIL);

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
    logger.error(
      `Failed to send ${copy.inlineLabel} export failed email`,
      error,
    );
  }
};
