const mockEnv = vi.hoisted(() => ({
  env: {
    NEXT_PUBLIC_DEMO_ORG_ID: undefined as string | undefined,
    NEXT_PUBLIC_DEMO_PROJECT_ID: undefined as string | undefined,
  },
}));

vi.mock("@/src/env.mjs", () => mockEnv);

import { authorize } from "@/src/features/rbac/authorize";
import {
  getDemoOrgMembership,
  withDemoProjectPolicy,
} from "@/src/features/auth/lib/demoProjectAccess";
import { type Policy } from "@/src/features/rbac/types";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
} from "@langfuse/shared/rbac";

const demoOrgId = "org-demo";
const demoProjectId = "prj-demo";
const tenant = OrganizationId(demoOrgId);
const demoProject = ProjectId(demoProjectId);

describe("demo project session access", () => {
  afterEach(() => {
    mockEnv.env.NEXT_PUBLIC_DEMO_ORG_ID = undefined;
    mockEnv.env.NEXT_PUBLIC_DEMO_PROJECT_ID = undefined;
  });

  it("grants view access to the configured project and leaves a stronger direct role in place", () => {
    mockEnv.env.NEXT_PUBLIC_DEMO_ORG_ID = demoOrgId;
    mockEnv.env.NEXT_PUBLIC_DEMO_PROJECT_ID = demoProjectId;

    const policies = withDemoProjectPolicy([]);
    const session = { policies: [policies] };

    expect(policies).toHaveLength(1);
    expect(policies[0]).toMatchObject({
      tenantId: tenant,
      roleId: SystemRoleId("VIEWER"),
      resources: [demoProject],
    });
    expect(policies[0]?.actions).not.toContain("organizationSettings:read");
    expect(policies[0]?.actions).not.toContain("project:update");

    expect(
      authorize(session, tenant, "project:read", demoProject).success,
    ).toBe(true);
    expect(authorize(session, tenant, "traces:read", demoProject).success).toBe(
      true,
    );
    expect(
      authorize(session, tenant, "project:update", demoProject).success,
    ).toBe(false);
    expect(
      authorize(
        session,
        tenant,
        "organizationSettings:read",
        OrganizationId(demoOrgId),
      ).success,
    ).toBe(false);
    expect(
      authorize(session, tenant, "project:read", ProjectId("prj-other"))
        .success,
    ).toBe(false);

    const adminProjectPolicy = systemRoleAccessRights.ADMIN.policies.find(
      (policy) => policy.resourceKind === "project",
    );
    const adminPolicy: Policy = {
      id: "admin:project",
      tenantId: tenant,
      roleId: SystemRoleId("ADMIN"),
      effect: "ALLOW",
      actions: adminProjectPolicy?.actions ?? [],
      resources: [ProjectId("*")],
    };
    const kept = withDemoProjectPolicy([adminPolicy]);
    expect(kept).toEqual([adminPolicy]);
    expect(
      authorize({ policies: [kept] }, tenant, "project:update", demoProject)
        .success,
    ).toBe(true);
  });

  it("returns the caller's policies unchanged when the demo project is not configured", () => {
    const existing: Policy[] = [];
    expect(withDemoProjectPolicy(existing)).toBe(existing);
  });

  it("builds the demo organization from env and skips it when the session already lists it", () => {
    mockEnv.env.NEXT_PUBLIC_DEMO_ORG_ID = demoOrgId;
    mockEnv.env.NEXT_PUBLIC_DEMO_PROJECT_ID = demoProjectId;

    expect(getDemoOrgMembership(new Set([demoOrgId]))).toEqual([]);

    const [membership] = getDemoOrgMembership(new Set());
    expect(membership?.organization.id).toBe(demoOrgId);
    expect(membership?.organization.aiFeaturesEnabled).toBe(true);
    expect(
      membership?.organization.projects.map((project) => project.id),
    ).toEqual([demoProjectId]);
  });
});
