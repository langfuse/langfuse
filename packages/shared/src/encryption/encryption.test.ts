import crypto from "crypto";
import { describe, expect, it, vi } from "vitest";

const { TEST_KEY } = vi.hoisted(() => ({
  TEST_KEY: "0".repeat(64),
}));

vi.mock("../env", () => ({
  env: { ENCRYPTION_KEY: TEST_KEY },
}));

import { decrypt, encrypt } from "./encryption";

describe("encryption", () => {
  it("round-trips empty string", () => {
    const encrypted = encrypt("");
    expect(decrypt(encrypted)).toBe("");
  });

  it("round-trips non-empty plaintext", () => {
    const encrypted = encrypt("sk-secret-value");
    expect(decrypt(encrypted)).toBe("sk-secret-value");
  });

  it("rejects extra colon-separated segments", () => {
    const encrypted = encrypt("hello");
    expect(() => decrypt(`${encrypted}:extra`)).toThrow(
      "Invalid or corrupted cipher format",
    );
  });

  it("rejects non-12-byte IVs", () => {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      Buffer.from(TEST_KEY, "hex"),
      iv,
    );
    const encrypted =
      cipher.update("hello", "utf8", "hex") + cipher.final("hex");
    const authTag = cipher.getAuthTag();
    const payload = `${iv.toString("hex")}:${encrypted}:${authTag.toString("hex")}`;

    expect(() => decrypt(payload)).toThrow(
      "Invalid or corrupted cipher format",
    );
  });

  it("rejects truncated GCM authentication tags", () => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      Buffer.from(TEST_KEY, "hex"),
      iv,
      { authTagLength: 8 },
    );
    const encrypted =
      cipher.update("hello", "utf8", "hex") + cipher.final("hex");
    const truncatedTag = cipher.getAuthTag();
    const payload = `${iv.toString("hex")}:${encrypted}:${truncatedTag.toString("hex")}`;

    expect(() => decrypt(payload)).toThrow(
      "Invalid or corrupted cipher format",
    );
  });
});
