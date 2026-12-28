import { describe, expect, it } from "vitest";

import { apiKeyRolesOfferedForScope } from "@/src/features/apiKeys/fns/apiKeyRolesOfferedForScope";

describe("apiKeyRolesOfferedForScope", () => {
  it("offers platform access on organization service account keys", () => {
    expect(apiKeyRolesOfferedForScope("organization")).toContain("OWNER");
  });

  it("keeps platform access off user keys", () => {
    expect(apiKeyRolesOfferedForScope("user")).not.toContain("OWNER");
  });

  it("offers user keys every other organization role", () => {
    expect(apiKeyRolesOfferedForScope("user")).toEqual(
      apiKeyRolesOfferedForScope("organization").filter(
        (role) => role !== "OWNER",
      ),
    );
  });
});
