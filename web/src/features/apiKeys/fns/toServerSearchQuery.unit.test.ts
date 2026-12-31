import { describe, expect, it } from "vitest";

import { maskSecretKey } from "./maskSecretKey";
import { toServerSearchQuery } from "./toServerSearchQuery";

describe("toServerSearchQuery", () => {
  const masked = maskSecretKey("sk-lf-0000-secret-7890");
  const publicKeys = new Map([[masked, "pk-lf-abc"]]);

  it("masks a secret key to its last four characters", () => {
    expect(masked).toBe("sk-lf-...7890");
  });

  it("sends the public key for a resolved masked secret key", () => {
    expect(toServerSearchQuery(`ci ${masked}`, publicKeys)).toBe(
      "ci pk-lf-abc",
    );
  });

  it("never sends secret key text, even for a mask it cannot resolve", () => {
    expect(toServerSearchQuery("sk-lf-...1111 ci", publicKeys)).toBe("ci");
    expect(toServerSearchQuery("sk-lf-...1111", publicKeys)).toBeNull();
  });

  it("leaves other searches alone", () => {
    expect(toServerSearchQuery("terraform", publicKeys)).toBe("terraform");
    expect(toServerSearchQuery(null, publicKeys)).toBeNull();
  });
});
