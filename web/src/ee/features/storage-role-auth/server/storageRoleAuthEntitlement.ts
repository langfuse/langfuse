import { type Plan, hasEntitlementBasedOnPlan } from "@langfuse/shared";
import { getCrossAccountRoleArn } from "@langfuse/shared/src/server/ee/storageRoleAuth/storageRoleCredentials";
import { type Session } from "next-auth";

export function getSessionPlanForProject({
  sessionUser,
  projectId,
}: {
  sessionUser: NonNullable<Session["user"]>;
  projectId: string;
}): Plan | null {
  const org = sessionUser.organizations.find((org) =>
    org.projects.some((project) => project.id === projectId),
  );
  return org?.plan ?? null;
}

export function getSessionPlanForOrg({
  sessionUser,
  orgId,
}: {
  sessionUser: NonNullable<Session["user"]>;
  orgId: string;
}): Plan | null {
  return (
    sessionUser.organizations.find((org) => org.id === orgId)?.plan ?? null
  );
}

// Only the organization's plan grants IAM role auth; Langfuse admins get no bypass.
export function canSessionUseStorageRoleAuth(params: {
  sessionUser: NonNullable<Session["user"]>;
  projectId: string;
}) {
  return canPlanUseStorageRoleAuth(getSessionPlanForProject(params));
}

export function canPlanUseStorageRoleAuth(plan: Plan | null) {
  return hasEntitlementBasedOnPlan({
    plan,
    entitlement: "storage-iam-role-auth",
  });
}

/** What a settings page or API response says about IAM role auth for a plan. */
export function getStorageRoleAuthAvailability(plan: Plan | null) {
  const deploymentRoleArn = getCrossAccountRoleArn();
  const planIncludesRoleAuth = canPlanUseStorageRoleAuth(plan);
  return {
    // Null when this deployment or the plan does not offer IAM role auth.
    crossAccountRoleArn: planIncludesRoleAuth ? deploymentRoleArn : null,
    // The deployment offers IAM role auth, but the plan does not.
    roleAuthRequiresUpgrade:
      deploymentRoleArn !== null && !planIncludesRoleAuth,
  };
}
