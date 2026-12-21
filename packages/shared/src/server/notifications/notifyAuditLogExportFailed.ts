import { logger } from "../logger";
import { sendAuditLogExportFailedEmail } from "../services/email/auditLogExportFailed/sendAuditLogExportFailedEmail";
import { getOrganizationAdminEmails } from "../services/getOrganizationAdminEmails";
import { buildOrganizationSettingsUrl } from "../utils/productUrl";
import { getAdminEmailEnv } from "./adminEmailEnv";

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
  const emailEnv = getAdminEmailEnv();
  if (!emailEnv) {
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
    env: emailEnv,
    subjectName: orgName,
    settingsUrl: buildOrganizationSettingsUrl({
      orgId,
      page: "audit-log-export",
    }),
    receiverEmails,
    disabledMessage,
  });
}
