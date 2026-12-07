import { env, type SharedEnv } from "../../../env";
import { isEnterpriseLicenseAvailable } from "../licenseCheck";

/**
 * When event-bucket encryption is turned on, throw if ENCRYPTION_KEY or the
 * enterprise license is missing. Web and worker call this at startup, and the
 * event-bucket client factory before it wraps a client.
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
