import { env } from "@/src/env.mjs";
import { type Policy } from "@/src/features/rbac/types";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
} from "@langfuse/shared/rbac";

/** wildcardProjectId is the project resource an organization role binds. */
const wildcardProjectId = ProjectId("*");

/** demoCreatedAt is a stable timestamp for the env-built demo project. */
const demoCreatedAt = new Date(0);

/** demoProjectPolicy is the view-only grant for the configured demo project, or none when that project is not configured. */
function demoProjectPolicy(): Policy | null {
  const orgId = env.NEXT_PUBLIC_DEMO_ORG_ID;
  const projectId = env.NEXT_PUBLIC_DEMO_PROJECT_ID;
  if (!orgId || !projectId) return null;

  const projectPolicy = systemRoleAccessRights.VIEWER.policies.find(
    (policy) => policy.resourceKind === "project",
  );
  if (!projectPolicy || projectPolicy.actions.length === 0) return null;

  return {
    id: "demo-project:VIEWER:project",
    tenantId: OrganizationId(orgId),
    roleId: SystemRoleId("VIEWER"),
    effect: "ALLOW",
    actions: projectPolicy.actions,
    resources: [ProjectId(projectId)],
  };
}

/**
 * withDemoProjectPolicy appends the demo-project grant when the user cannot
 * already read that project. An exact project policy replaces a wildcard for
 * the same project, so an existing allow is left as it is.
 */
export function withDemoProjectPolicy(policies: Policy[]): Policy[] {
  const demoPolicy = demoProjectPolicy();
  if (!demoPolicy) return policies;
  if (allowsProjectRead(policies, demoPolicy)) return policies;
  return [...policies, demoPolicy];
}

/** allowsProjectRead reports whether policies already allow reading the demo project. */
function allowsProjectRead(policies: Policy[], demoPolicy: Policy): boolean {
  const [projectId] = demoPolicy.resources;
  if (!projectId) return false;
  return policies.some(
    (policy) =>
      policy.effect === "ALLOW" &&
      (policy.tenantId === demoPolicy.tenantId ||
        policy.tenantId === OrganizationId("*")) &&
      policy.actions.includes("project:read") &&
      (policy.resources.includes(projectId) ||
        policy.resources.includes(wildcardProjectId)),
  );
}

/**
 * getDemoOrgMembership returns the demo organization for a session that does not already list it.
 * The org and project ids come from env, so the membership is not loaded from the database.
 */
export function getDemoOrgMembership(memberOrgIds: ReadonlySet<string>) {
  const orgId = env.NEXT_PUBLIC_DEMO_ORG_ID;
  const projectId = env.NEXT_PUBLIC_DEMO_PROJECT_ID;
  if (!orgId || !projectId || memberOrgIds.has(orgId)) return [];

  return [
    {
      organization: {
        id: orgId,
        name: "Demo",
        cloudConfig: null,
        metadata: {},
        // Opens the in-app agent. startRun still requires the organization row's own flag.
        aiFeaturesEnabled: true,
        aiTelemetryEnabled: false,
        accessAuditLogEnabled: false,
        publicSharingDisabled: false,
        featureFlagOrgDefaults: [],
        projects: [
          {
            id: projectId,
            name: "Demo",
            retentionDays: null,
            hasTraces: true,
            deletedAt: null,
            metadata: {},
            createdAt: demoCreatedAt,
          },
        ],
      },
    },
  ];
}
