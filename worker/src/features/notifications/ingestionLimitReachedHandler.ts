import { render } from "@react-email/render";
import { sanitizeEmailSubject } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  createMailTransport,
  getEmailAppBaseUrl,
  getOrganizationAdminEmails,
  getProjectAdminEmails,
  logger,
  type NotificationEventType,
} from "@langfuse/shared/src/server";
import { IngestionLimitReachedEmailTemplate } from "@langfuse/shared/src/server/services/email/ingestionLimitReached/IngestionLimitReachedEmailTemplate";

import { env } from "../../env";

type IngestionLimitReachedPayload = Omit<
  Extract<NotificationEventType, { type: "INGESTION_LIMIT_REACHED" }>,
  "type"
>;

/**
 * Tells organization owners and admins, and for a project limit also the
 * project's own, that a limit now blocks ingestion. Fails the job only when no
 * email was delivered, so a retry never repeats a delivered one.
 */
export async function handleIngestionLimitReachedNotification({
  orgId,
  projectId,
  enforcedByOrg,
  interval,
  limitValue,
  resetsAt,
}: IngestionLimitReachedPayload) {
  const baseUrl = getEmailAppBaseUrl(env);
  const { EMAIL_FROM_ADDRESS, SMTP_CONNECTION_URL } = env;
  if (!EMAIL_FROM_ADDRESS || !SMTP_CONNECTION_URL || !baseUrl) {
    logger.warn("Email is not configured, skipping ingestion limit email", {
      orgId,
    });
    return;
  }

  const organization = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { name: true },
  });
  const project = projectId
    ? await prisma.project.findFirst({
        where: { id: projectId, orgId, deletedAt: null },
        select: { name: true },
      })
    : null;
  if (!organization || (projectId && !project)) return;

  const recipients = new Set([
    ...(await getOrganizationAdminEmails(orgId)),
    ...(projectId ? await getProjectAdminEmails(projectId) : []),
  ]);
  if (recipients.size === 0) return;

  const projectName = project?.name ?? null;
  const isManagedByOrg = !projectId || enforcedByOrg;
  const link = isManagedByOrg
    ? `${baseUrl}/organization/${orgId}/settings/ingestion-limits`
    : `${baseUrl}/project/${projectId}/settings`;
  const resetsAtLabel = `${new Date(resetsAt).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  })} UTC`;
  const subject = `Ingestion blocked for ${projectName ? "project" : "organization"} "${sanitizeEmailSubject(projectName ?? organization.name)}"`;

  const mailer = createMailTransport(SMTP_CONNECTION_URL);
  const results = await Promise.allSettled(
    [...recipients].map(async (to) =>
      mailer.sendMail({
        to,
        from: `Langfuse <${EMAIL_FROM_ADDRESS}>`,
        subject,
        html: await render(
          IngestionLimitReachedEmailTemplate({
            orgName: organization.name,
            projectName,
            isManagedByOrg,
            interval: interval.toLowerCase(),
            limitValue,
            resetsAt: resetsAtLabel,
            receiverEmail: to,
            link,
            emailFromAddress: EMAIL_FROM_ADDRESS,
          }),
        ),
      }),
    ),
  );

  const failures = results.filter((result) => result.status === "rejected");
  if (failures.length === results.length) throw failures[0].reason;
  if (failures.length > 0) {
    logger.error("Failed to send some ingestion limit emails", {
      orgId,
      failed: failures.length,
      error: failures[0].reason,
    });
  }
}
