// @vitest-environment node

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { apiKeyResourceOptions } from "@/src/features/apiKeys/fns/apiKeyResourceOptions";
import { defaultApiKeyResource } from "@/src/features/apiKeys/fns/defaultApiKeyResource";

const org = {
  id: "org-1",
  name: "Acme",
  projects: [
    { id: "project-1", name: "Checkout" },
    { id: "project-2", name: "Search" },
    { id: "project-3", name: "Old", deletedAt: new Date() },
  ],
};

describe("apiKeyResourceOptions", () => {
  it("enables the org and every live project for an org owner", () => {
    const options = apiKeyResourceOptions({
      ctx: createSession({
        organizations: [
          {
            id: "org-1",
            role: "OWNER",
            projects: [{ id: "project-1" }, { id: "project-2" }],
          },
        ],
      }),
      org,
      hasAdminApi: true,
    });

    expect(options.organization.disabledReason).toBeUndefined();
    expect(options.projects.map((p) => p.label)).toEqual([
      "Checkout",
      "Search",
    ]);
    expect(options.projects.every((p) => !p.disabledReason)).toBe(true);
  });

  it("disables the org and projects the caller doesn't admin", () => {
    const options = apiKeyResourceOptions({
      ctx: createSession({
        organizations: [
          {
            id: "org-1",
            role: "MEMBER",
            projects: [{ id: "project-1", role: "ADMIN" }, { id: "project-2" }],
          },
        ],
      }),
      org,
      hasAdminApi: true,
    });

    expect(options.organization.disabledReason).toBe("Requires org owner");
    expect(options.projects.map((p) => p.disabledReason)).toEqual([
      undefined,
      "Requires project admin",
    ]);
    expect(
      defaultApiKeyResource(options, { orgId: "org-1" })?.resource,
    ).toEqual({ projectId: "project-1" });
  });

  it("disables the org without the admin API plan", () => {
    const options = apiKeyResourceOptions({
      ctx: createSession({ organizations: [{ id: "org-1", role: "OWNER" }] }),
      org,
      hasAdminApi: false,
    });

    expect(options.organization.disabledReason).toBe(
      "Not included in your plan",
    );
  });
});
