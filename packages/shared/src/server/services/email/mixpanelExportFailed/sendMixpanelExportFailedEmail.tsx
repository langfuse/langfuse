import {
  sendIntegrationExportFailedEmail,
  type SendIntegrationExportFailedEmailParams,
} from "../integrationExportFailed/sendIntegrationExportFailedEmail";
import { type IntegrationExportFailedEmailCopy } from "../integrationExportFailed/IntegrationExportFailedEmailTemplate";

export type SendMixpanelExportFailedEmailParams =
  SendIntegrationExportFailedEmailParams;

export const mixpanelExportFailedEmailCopy: IntegrationExportFailedEmailCopy = {
  subjectLabel: "Mixpanel",
  headingLabel: "Mixpanel",
  inlineLabel: "Mixpanel",
};

export const sendMixpanelExportFailedEmail = (
  params: SendMixpanelExportFailedEmailParams,
) => sendIntegrationExportFailedEmail(mixpanelExportFailedEmailCopy, params);
