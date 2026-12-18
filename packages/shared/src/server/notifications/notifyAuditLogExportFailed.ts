import { env } from "../../env";
import { logger } from "../logger";
import { sendAuditLogExportFailedEmail } from "../services/email/auditLogExportFailed/sendAuditLogExportFailedEmail";
import { getOrganizationAdminEmails } from "../services/getOrganizationAdminEmails";

/**
 * Emails an organization's owners and admins that its audit log export failed,
 * or was disabled when `disabledMessage` is set. Organizations have no
 * notification channels, so email is the only route. The caller owns dedup.
 */
export async function notifyAuditLogExportFailed({
  orgId,
  orgName,
  disabledMessage,
}: {
  orgId: string;
  orgName: string;
  disabledMessage?: string;
}): Promise<void> {
  if (
    !env.EMAIL_FROM_ADDRESS ||
    !env.SMTP_CONNECTION_URL ||
    !env.NEXTAUTH_URL
  ) {
    logger.warn(
      `notifyAuditLogExportFailed: missing email env vars; skipping admin emails for organization ${orgId}`,
    );
    return;
  }

  const receiverEmails = await getOrganizationAdminEmails(orgId);
  if (receiverEmails.length === 0) {
    logger.warn(
      `notifyAuditLogExportFailed: no organization admins found for organization ${orgId}; skipping admin emails`,
    );
    return;
  }

  await sendAuditLogExportFailedEmail({
    env: {
      EMAIL_FROM_ADDRESS: env.EMAIL_FROM_ADDRESS,
      SMTP_CONNECTION_URL: env.SMTP_CONNECTION_URL,
      NEXTAUTH_URL: env.NEXTAUTH_URL,
      CLOUD_CRM_EMAIL: env.CLOUD_CRM_EMAIL,
    },
    subjectName: orgName,
    settingsUrl: `${env.NEXTAUTH_URL}/organization/${orgId}/settings/audit-log-export`,
    receiverEmails,
    disabledMessage,
  });
}
