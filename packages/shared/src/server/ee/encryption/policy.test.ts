import { describe, expect, it } from "vitest";
import { env, type SharedEnv } from "../../../env";
import { assertEncryptionConfig } from "./policy";

const withEnv = (overrides: Partial<SharedEnv>): SharedEnv => ({
  ...env,
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
  LANGFUSE_EE_LICENSE_KEY: undefined,
  ENCRYPTION_KEY: undefined,
  LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED: "false",
  ...overrides,
});

const configured = {
  LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED: "true",
  LANGFUSE_EE_LICENSE_KEY: "langfuse_ee_test",
  ENCRYPTION_KEY: "ab".repeat(32),
} as const;

describe("event-bucket encryption policy", () => {
  it("refuses to start when the setting is on without a key or license", () => {
    expect(() => assertEncryptionConfig(withEnv(configured))).not.toThrow();
    expect(() => assertEncryptionConfig(withEnv({}))).not.toThrow();
    expect(() =>
      assertEncryptionConfig(
        withEnv({ ...configured, ENCRYPTION_KEY: undefined }),
      ),
    ).toThrow(/ENCRYPTION_KEY/);
    expect(() =>
      assertEncryptionConfig(
        withEnv({ ...configured, LANGFUSE_EE_LICENSE_KEY: undefined }),
      ),
    ).toThrow(/enterprise license/);
  });
});
