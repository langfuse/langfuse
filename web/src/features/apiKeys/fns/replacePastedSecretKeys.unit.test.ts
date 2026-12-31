import { describe, expect, it, vi } from "vitest";

import { replacePastedSecretKeys } from "./replacePastedSecretKeys";

const secret = "sk-lf-1111aaaa-2222-3333-4444-555566667777";

describe("replacePastedSecretKeys", () => {
  it("replaces a secret key with the public key of its key", async () => {
    const result = await replacePastedSecretKeys(
      `user:ada ${secret}`,
      async () => "pk-lf-abc",
    );
    expect(result).toEqual({ text: "user:ada pk-lf-abc", unmatched: 0 });
  });

  it("drops a secret key no visible key matches", async () => {
    const result = await replacePastedSecretKeys(
      `ci ${secret} pipeline`,
      async () => null,
    );
    expect(result).toEqual({ text: "ci pipeline", unmatched: 1 });
  });

  it("drops the secret key when the lookup fails", async () => {
    const result = await replacePastedSecretKeys(secret, async () => {
      throw new Error("network");
    });
    expect(result.text).not.toContain("sk-lf-");
    expect(result.unmatched).toBe(1);
  });

  it("leaves text without a secret key alone and looks nothing up", async () => {
    const findPublicKey = vi.fn();
    const result = await replacePastedSecretKeys("terraform", findPublicKey);
    expect(result).toEqual({ text: "terraform", unmatched: 0 });
    expect(findPublicKey).not.toHaveBeenCalled();
  });
});
