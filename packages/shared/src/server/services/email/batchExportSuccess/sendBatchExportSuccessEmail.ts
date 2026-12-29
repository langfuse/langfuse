import { render } from "@react-email/render";
import { createMailTransport, getEmailSender } from "../transport";

import { BatchExportSuccessEmailTemplate } from "./BatchExportSuccessEmailTemplate";
import { logger } from "../../../logger";

type SendBatchExportSuccessParams = {
  env: Partial<
    Record<"EMAIL_FROM_ADDRESS" | "SMTP_CONNECTION_URL", string | undefined>
  >;
  receiverEmail: string;
  downloadLink: string;
  userName: string;
  batchExportName: string;
  downloadWindowHours: number;
};

export const sendBatchExportSuccessEmail = async ({
  env,
  receiverEmail,
  downloadLink,
  userName,
  batchExportName,
  downloadWindowHours,
}: SendBatchExportSuccessParams) => {
  if (!env.EMAIL_FROM_ADDRESS || !env.SMTP_CONNECTION_URL) {
    logger.error("Missing environment variables for sending email.");
    return;
  }

  try {
    const mailer = createMailTransport(env.SMTP_CONNECTION_URL);
    const htmlTemplate = await render(
      BatchExportSuccessEmailTemplate({
        receiverEmail,
        downloadLink,
        userName,
        batchExportName,
        downloadWindowHours,
      }),
    );

    await mailer.sendMail({
      to: receiverEmail,
      from: getEmailSender(env.EMAIL_FROM_ADDRESS),
      subject: "Your data export is ready",
      html: htmlTemplate,
    });
  } catch (error) {
    logger.error(error);
  }
};
