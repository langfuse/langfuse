import { env, type SharedEnv } from "../../../env";
import { isEnterpriseLicenseAvailable } from "../licenseCheck";

/**
 * Whether new event-bucket objects are encrypted: an enterprise license and
 * LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED. Reads decrypt LFE1 objects
 * whatever this returns, so data stays readable if a license lapses.
 */
export function isEventBucketEncryptionEnabled(
  envOverride?: SharedEnv,
): boolean {
  const e = envOverride ?? env;
  return (
    e.LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED === "true" &&
    isEnterpriseLicenseAvailable(e)
  );
}

/**
 * Startup check: when encryption is turned on, stop instead of silently
 * writing plaintext because ENCRYPTION_KEY or the license is missing.
 */
export function assertEncryptionConfig(envOverride?: SharedEnv): void {
  const e = envOverride ?? env;
  if (e.LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED !== "true") return;

  const missing: string[] = [];
  if (!e.ENCRYPTION_KEY || !/^[0-9a-fA-F]{64}$/.test(e.ENCRYPTION_KEY)) {
    missing.push("ENCRYPTION_KEY (64 hex characters)");
  }
  if (!isEnterpriseLicenseAvailable(e)) {
    missing.push(
      "an enterprise license (LANGFUSE_EE_LICENSE_KEY starting with langfuse_ee_ or lf_gov_)",
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED=true requires ${missing.join(" and ")}.`,
    );
  }
}
