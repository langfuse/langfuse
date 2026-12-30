import { env } from "../../env";

/** The SMTP and URL settings the admin notification emails receive. */
export type AdminEmailEnv = {
  EMAIL_FROM_ADDRESS: string;
  SMTP_CONNECTION_URL: string;
  NEXTAUTH_URL: string;
  CLOUD_CRM_EMAIL: string | undefined;
};

/** The admin email settings, or null when email is not configured. */
export const getAdminEmailEnv = (): AdminEmailEnv | null =>
  env.EMAIL_FROM_ADDRESS && env.SMTP_CONNECTION_URL && env.NEXTAUTH_URL
    ? {
        EMAIL_FROM_ADDRESS: env.EMAIL_FROM_ADDRESS,
        SMTP_CONNECTION_URL: env.SMTP_CONNECTION_URL,
        NEXTAUTH_URL: env.NEXTAUTH_URL,
        CLOUD_CRM_EMAIL: env.CLOUD_CRM_EMAIL,
      }
    : null;
