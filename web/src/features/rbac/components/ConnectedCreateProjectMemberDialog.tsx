import { entitlementAccess, planLabels } from "@langfuse/shared";
import type { ComponentProps } from "react";

import { hasPricingPlan } from "@/src/ee/features/billing/fns/hasPricingPlan";
import { planDialogHref } from "@/src/ee/features/billing/utils/planDialogLink";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";
import {
  useEntitlementLimit,
  useHasEntitlement,
  usePlan,
} from "@/src/features/entitlements/hooks";
import { useLock } from "@/src/features/plan-locks/hooks";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { CreateProjectMemberDialog } from "@/src/features/rbac/components/CreateProjectMemberDialog";
import { getSeatState } from "@/src/features/rbac/fns/getSeatState";
import type { MemberInviteSurface } from "@/src/features/rbac/types/memberInviteAnalytics";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { describeInvitesSent } from "@/src/features/rbac/fns/describeInvitesSent";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { default as useIsFeatureEnabled } from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { useOrganization } from "@/src/features/organizations/hooks";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { usePlanLockTracking } from "@/src/features/plan-locks/usePlanLockTracking";
import { api } from "@/src/utils/api";

const unlimitedMembersPlan = [...stripeProducts]
  .sort((a, b) => (a.orderKey ?? 0) - (b.orderKey ?? 0))
  .find(
    ({ mappedPlan }) =>
      entitlementAccess[mappedPlan].entitlementLimits[
        "organization-member-count"
      ] === false,
  )?.mappedPlan;

type ConnectedCreateProjectMemberDialogProps = Pick<
  ComponentProps<typeof CreateProjectMemberDialog>,
  "project" | "defaultOrgRole"
> & {
  closeDialog: () => void;
  orgId: string;
  surface: MemberInviteSurface;
  createProjectMemberMutation: Pick<
    ReturnType<typeof api.members.create.useMutation>,
    "isPending" | "mutateAsync"
  >;
};

export function ConnectedCreateProjectMemberDialog({
  orgId,
  surface,
  closeDialog,
  project,
  defaultOrgRole,
  createProjectMemberMutation,
}: ConnectedCreateProjectMemberDialogProps) {
  const organizationName = useOrganization(orgId || null)?.name ?? "";
  const capture = usePostHogClientCapture();
  const plan = usePlan();
  const orgMemberLimit = useEntitlementLimit("organization-member-count");
  const hasOrgAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationMembers:CUD",
  });
  const hasProjectAccess = useHasProjectAccess({
    projectId: project?.id,
    scope: "projectMembers:CUD",
  });
  const canManageOrgOwnership = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:manageOwnership",
  });
  const canManageProjectOwnership = canManageOrgOwnership;
  const hasProjectRoleEntitlement = useHasEntitlement("rbac-project-roles");
  const projectRoleLock = useLock("project-roles", { hasAccess: true });
  const isAiGatewayEnabled = useIsFeatureEnabled("aiGateway", {
    organizationId: orgId,
  });
  const hasOnlySingleProjectAccess =
    !hasOrgAccess && hasProjectAccess && hasProjectRoleEntitlement;
  const {
    onActionClick: trackProjectRoleLock,
    onAfterRead: trackProjectRoleLockRead,
  } = usePlanLockTracking({
    lockId: "project-roles",
    surface: "invite",
    // Counted only where the dialog shows the lock: to people who manage the
    // organization's members. Project-only managers get another dialog with the
    // feature, so an upgrade would not show them this field.
    state:
      project !== undefined && hasOrgAccess
        ? projectRoleLock.state
        : { kind: "open" },
    plan: projectRoleLock.plan,
  });
  const canManageBilling = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "langfuseCloudBilling:CRUD",
  });
  const input = { orgId, page: 0, limit: 1 };
  const options = {
    enabled: hasOrgAccess && typeof orgMemberLimit === "number",
    refetchOnWindowFocus: true,
  };
  const members = api.members.allFromOrg.useQuery(input, options);
  const invites = api.members.allInvitesFromOrg.useQuery(input, options);
  const seatLimit =
    typeof orgMemberLimit === "number" &&
    plan !== undefined &&
    members.data &&
    invites.data
      ? {
          used: members.data.totalCount + invites.data.totalCount,
          max: orgMemberLimit,
          planName: planLabels[plan],
          upgradePlanName:
            unlimitedMembersPlan && planLabels[unlimitedMembersPlan],
          billingHref: canManageBilling
            ? planDialogHref(
                orgId,
                "lock",
                hasPricingPlan(unlimitedMembersPlan)
                  ? unlimitedMembersPlan
                  : undefined,
                "members",
              )
            : undefined,
        }
      : undefined;
  const seatLock = useLock("members", {
    hasAccess: hasOrgAccess,
    used: seatLimit?.used,
  });
  const { onActionClick: trackSeatLock } = usePlanLockTracking({
    lockId: "members",
    surface: "invite",
    // Counted where the dialog shows the seats line: once the seat counts have loaded.
    state: seatLimit ? seatLock.state : { kind: "open" },
    plan: seatLock.plan,
  });

  return (
    <CreateProjectMemberDialog
      organizationName={organizationName}
      project={project}
      defaultOrgRole={defaultOrgRole}
      isPending={createProjectMemberMutation.isPending}
      hasOnlySingleProjectAccess={hasOnlySingleProjectAccess}
      hasProjectRoleEntitlement={hasProjectRoleEntitlement}
      projectRoleLock={
        hasOrgAccess && projectRoleLock.state.kind === "plan"
          ? {
              id: "project-roles",
              ...projectRoleLock,
              onActionClick: trackProjectRoleLock,
              onAfterRead: trackProjectRoleLockRead,
            }
          : null
      }
      canManageOrgOwnership={canManageOrgOwnership}
      canManageProjectOwnership={canManageProjectOwnership}
      isAiGatewayEnabled={isAiGatewayEnabled}
      onDone={closeDialog}
      seatLimit={seatLimit}
      // Failed counts don't block sending; the server still enforces the limit.
      isCountingSeats={members.isLoading || invites.isLoading}
      inviteMembers={(values) => {
        capture(
          project
            ? "project_settings:send_membership_invitation"
            : "organization_settings:send_membership_invitation",
          {
            orgRole: values.orgRole,
            projectRole: values.projectRole,
            emailCount: values.emails.length,
            surface,
            seatState: getSeatState(seatLimit, values.emails.length),
          },
        );
        return createProjectMemberMutation.mutateAsync({
          orgId,
          emails: values.emails,
          orgRole: values.orgRole,
          projectId: project?.id,
          projectRole:
            values.projectRole === "NONE" ? undefined : values.projectRole,
        });
      }}
      onAllInvited={(result) => {
        if (surface !== "members_settings") {
          // oxlint-disable-next-line typescript/no-deprecated -- Invite emails sent from non-settings surfaces after dialog closes.
          showSuccessToast({
            operation: "members.create",
            ...describeInvitesSent(result),
          });
        }
        closeDialog();
      }}
      onBeforeOpenBilling={(chipCount) => {
        capture("members:invite_upgrade_click", {
          surface,
          seatState: getSeatState(seatLimit, chipCount),
          emailCount: chipCount,
          isOwner: canManageBilling,
        });
        trackSeatLock("upgrade");
      }}
    />
  );
}
