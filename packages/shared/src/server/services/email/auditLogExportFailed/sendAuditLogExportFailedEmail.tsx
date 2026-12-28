import {
  sendIntegrationExportFailedEmail,
  type SendIntegrationExportFailedEmailParams,
} from "../integrationExportFailed/sendIntegrationExportFailedEmail";
import { type IntegrationExportFailedEmailCopy } from "../integrationExportFailed/IntegrationExportFailedEmailTemplate";

const auditLogExportFailedEmailCopy: IntegrationExportFailedEmailCopy = {
  subjectLabel: "Audit log",
  headingLabel: "Audit Log",
  inlineLabel: "audit log",
};

/** The failure email of an organization's audit log export. */
export const sendAuditLogExportFailedEmail = (
  params: Omit<SendIntegrationExportFailedEmailParams, "subjectKind">,
) =>
  sendIntegrationExportFailedEmail(auditLogExportFailedEmailCopy, {
    ...params,
    subjectKind: "organization",
  });
