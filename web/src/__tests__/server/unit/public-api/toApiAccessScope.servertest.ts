import { describe, expect, it } from "vitest";

import { InternalServerError } from "@langfuse/shared";

import {
  ingestionSuspendedError,
  toApiAccessScope,
} from "@/src/features/public-api/server/toApiAccessScope";
import { type Principal } from "@/src/features/auth/policy/types";

const scopeOrg = {
  orgId: "org_1",
  organizationCreatedAt: "2026-09-16T00:00:00.000Z",
  plan: "oss" as const,
  rateLimitOverrides: [],
  projectIds: ["prj_1"],
  isIngestionSuspended: false,
  accessAuditLogEnabled: false,
};

const apiKeyPrincipal = (
  scope: "ORGANIZATION" | "PROJECT",
  presentation: "privateKey" | "publicKey" = "privateKey",
): Principal => ({
  kind: "apiKey",
  apiKeyId: "key_1",
  userId: null,
  isInAppAgentKey: false,
  publicKey: "pk-lf-1",
  scope,
  presentation,
  organizations: [scopeOrg],
  boundResource:
    scope === "ORGANIZATION"
      ? { orgId: "org_1" }
      : { orgId: "org_1", projectId: "prj_1" },
});

const projectScope = {
  projectId: "prj_1",
  orgId: "org_1",
  organizationCreatedAt: "2026-09-16T00:00:00.000Z",
  plan: "oss",
  rateLimitOverrides: [],
  apiKeyId: "key_1",
  publicKey: "pk-lf-1",
  isIngestionSuspended: false,
  isInAppAgentKey: false,
  accessAuditLogEnabled: false,
};

describe("toApiAccessScope", () => {
  it("maps an api key and its organization onto the organization scope", () => {
    expect(
      toApiAccessScope(apiKeyPrincipal("ORGANIZATION"), {
        orgId: "org_1",
        projectId: null,
      }),
    ).toEqual({
      projectId: null,
      orgId: "org_1",
      organizationCreatedAt: "2026-09-16T00:00:00.000Z",
      plan: "oss",
      rateLimitOverrides: [],
      apiKeyId: "key_1",
      publicKey: "pk-lf-1",
      isIngestionSuspended: false,
      isInAppAgentKey: false,
      accessAuditLogEnabled: false,
    });
  });

  it("maps an api key and its organization onto the project scope", () => {
    expect(
      toApiAccessScope(apiKeyPrincipal("PROJECT"), {
        orgId: "org_1",
        projectId: "prj_1",
      }),
    ).toEqual(projectScope);
  });

  it("maps an admin principal onto the self-host admin scope", () => {
    expect(
      toApiAccessScope(
        { kind: "admin", userId: null },
        { orgId: "org_1", projectId: "prj_1" },
      ),
    ).toEqual({
      projectId: "prj_1",
      orgId: "org_1",
      plan: "oss",
      rateLimitOverrides: [],
      apiKeyId: "ADMIN_API_KEY",
      publicKey: "ADMIN_API_KEY",
      isIngestionSuspended: false,
      isInAppAgentKey: false,
      accessAuditLogEnabled: null,
    });
  });

  it("500s an unmappable principal kind", () => {
    expect(() =>
      toApiAccessScope(
        {
          kind: "user",
          user: { id: "u_1", name: null, email: null },
          organizations: [],
        },
        { orgId: "org_1", projectId: null },
      ),
    ).toThrow(InternalServerError);
  });

  it("formats 403 error naming the monthly cap and org billing link", () => {
    const capError = ingestionSuspendedError({
      orgId: "org_1",
      monthlyIngestionLimit: 100_000,
    });
    expect(capError.httpCode).toBe(403);
    expect(capError.message).toContain(
      "Monthly ingestion cap of 100,000 units reached for this organization",
    );
    expect(capError.message).toContain("/organization/org_1/settings/billing");

    const freeTierError = ingestionSuspendedError({
      orgId: "org_1",
      monthlyIngestionLimit: null,
    });
    expect(freeTierError.message).toBe(
      "Ingestion suspended: Usage threshold exceeded. Please upgrade your plan.",
    );
  });
});
