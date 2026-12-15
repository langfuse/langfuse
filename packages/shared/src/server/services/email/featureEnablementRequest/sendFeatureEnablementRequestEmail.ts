import { render } from "@react-email/render";
import { createMailTransport } from "../transport";

import { FeatureEnablementRequestTemplate } from "./FeatureEnablementRequestEmailTemplate";
import { logger } from "../../../logger";
import { getEmailAppBaseUrl } from "../getEmailAppBaseUrl";

type SendFeatureEnablementRequestParams = {
  env: Partial<
    Record<
      | "EMAIL_FROM_ADDRESS"
      | "SMTP_CONNECTION_URL"
      | "NEXT_PUBLIC_LANGFUSE_CLOUD_REGION"
      | "NEXTAUTH_URL",
      string | undefined
    >
  >;
  to: string[];
  requesterName: string;
  requesterEmail: string;
  featureName: string;
  actionVerb?: "enable" | "set up";
  settingName?: string;
  setupInstructions?: string;
  actionLabel?: string;
  orgName: string;
  /** App path the admin should open, e.g. `/organization/<id>/settings`. */
  settingsPath: string;
};

/** Emails each admin individually. Returns true when at least one email was
 * accepted, false when email is not configured or no email went out. */
export const sendFeatureEnablementRequestEmail = async ({
  env,
  to,
  requesterName,
  requesterEmail,
  featureName,
  actionVerb = "enable",
  settingName,
  setupInstructions,
  actionLabel,
  orgName,
  settingsPath,
}: SendFeatureEnablementRequestParams): Promise<boolean> => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.error(
      "Missing environment variables for sending feature enablement request email.",
    );
    return false;
  }

  const baseUrl = getEmailAppBaseUrl(env);
  if (!baseUrl) {
    logger.error(
      "Missing NEXTAUTH_URL or NEXT_PUBLIC_LANGFUSE_CLOUD_REGION environment variable.",
    );
    return false;
  }

  const settingsLink = `${baseUrl}${settingsPath}`;
  const mailer = createMailTransport(env.SMTP_CONNECTION_URL);
  const emailFromAddress = env.EMAIL_FROM_ADDRESS;

  const results = await Promise.all(
    to.map(async (receiverEmail): Promise<boolean> => {
      try {
        const html = await render(
          FeatureEnablementRequestTemplate({
            requesterName,
            requesterEmail,
            featureName,
            actionVerb,
            settingName,
            setupInstructions,
            actionLabel,
            orgName,
            receiverEmail,
            settingsLink,
            emailFromAddress,
          }),
        );

        const info = await mailer.sendMail({
          to: receiverEmail,
          from: `Langfuse <${emailFromAddress}>`,
          replyTo: requesterEmail || undefined,
          subject: `${requesterName} asked you to ${actionVerb} ${featureName} for "${orgName}" on Langfuse`,
          html,
        });
        // SES sends no per-recipient lists; SMTP lists refused recipients.
        return (info.rejected?.length ?? 0) === 0;
      } catch (error) {
        logger.error(error);
        return false;
      }
    }),
  );

  return results.some(Boolean);
};
