import { type Dispatch, type SetStateAction, useMemo, useState } from "react";
import { PlusIcon } from "@langfuse/icons";
import { useSession } from "next-auth/react";
import {
  ArrayParam,
  StringParam,
  useQueryParam,
  withDefault,
} from "use-query-params";
import { type Role } from "@langfuse/shared";
import { organizationRoleAccessRights } from "@langfuse/shared/rbac";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import useSessionStorage from "@/src/components/useSessionStorage";
import { env } from "@/src/env.mjs";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { default as useIsFeatureEnabled } from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { useIsGroupsUiEnabled } from "@/src/features/groups/hooks/useIsGroupsUiEnabled";
import { ConnectedCreateProjectMemberDialogController } from "@/src/features/rbac/components/ConnectedCreateProjectMemberDialogController";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useDeleteOrgMembership } from "@/src/features/rbac/hooks/useDeleteOrgMembership";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { safeExtract } from "@/src/utils/map-utils";
import type { RouterOutput } from "@/src/utils/types";
import {
  MembersSettingsTable,
  type MembersSettingsTableRow,
} from "./MembersSettingsTable";
import { RemoveMemberDialog } from "./RemoveMemberDialog";

const EMPTY_ERROR_MAP: ReadonlyMap<string, string> = new Map();

export function ConnectedMembersSettingsTable({
  orgId,
  project,
}: {
  orgId: string;
  project?: { id: string; name: string };
}) {
  const session = useSession();

  const utils = api.useUtils();

  const hasOrgViewAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationMembers:read",
  });

  const hasProjectViewAccess =
    useHasProjectAccess({
      projectId: project?.id,
      scope: "projectMembers:read",
    }) || hasOrgViewAccess;

  const hasOrgCudAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationMembers:CUD",
  });

  const hasProjectCudAccess = useHasProjectAccess({
    projectId: project?.id,
    scope: "projectMembers:CUD",
  });

  const canSeeProjectGroups = useHasProjectAccess({
    projectId: project?.id,
    scope: "projectGroups:read",
  });

  const canSeeOrgGroups = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "groups:read",
  });

  const canManageOrgOwnership = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:manageOwnership",
  });

  const isAiGatewayEnabled = useIsFeatureEnabled("aiGateway", {
    organizationId: orgId,
  });

  const canManageProjectOwnership = canManageOrgOwnership;

  const projectRolesEntitlement = useHasEntitlement("rbac-project-roles");
  const isGroupsEnabled = useIsGroupsUiEnabled();
  const [updatingOrgRoleMembershipIds, setUpdatingOrgRoleMembershipIds] =
    useState<Set<string>>(() => new Set());
  const [
    updatingProjectRoleMembershipIds,
    setUpdatingProjectRoleMembershipIds,
  ] = useState<Set<string>>(() => new Set());
  const [orgRoleErrors, setOrgRoleErrors] = useState<Map<string, string>>(
    () => new Map(),
  );
  const [projectRoleErrors, setProjectRoleErrors] = useState<
    Map<string, string>
  >(() => new Map());

  const [searchQuery, setSearchQuery] = useQueryParam(
    "search",
    withDefault(StringParam, null),
  );

  const [rolesParam, setRolesParam] = useQueryParam("roles", ArrayParam);
  const roles = (rolesParam ?? []).filter(isRole);
  const rolesKey = roles.toSorted().join(",");
  const searchKey = searchQuery ?? "";
  const filterKey = `${rolesKey}\0${searchKey}`;

  const [pageSize, setPageSize] = useSessionStorage(
    project
      ? `projectMembers_${project.id}_pageSize`
      : `orgMembers_${orgId}_pageSize`,
    10,
  );
  const [pageIndex, setPageIndex] = useState(0);
  const [pageIndexFilterKey, setPageIndexFilterKey] = useState(filterKey);
  if (pageIndexFilterKey !== filterKey) {
    setPageIndexFilterKey(filterKey);
    setPageIndex(0);
  }

  const paginationState = { pageIndex, pageSize };

  const membersViaOrg = api.members.allFromOrg.useQuery(
    {
      orgId,
      searchQuery: searchQuery ?? undefined,
      roles,
      page: paginationState.pageIndex,
      limit: paginationState.pageSize,
    },
    { enabled: !project && hasOrgViewAccess },
  );

  const membersViaProject = api.members.allFromProject.useQuery(
    {
      projectId: project?.id ?? "NOT ENABLED",
      searchQuery: searchQuery ?? undefined,
      roles,
      page: paginationState.pageIndex,
      limit: paginationState.pageSize,
    },
    { enabled: Boolean(project) && hasProjectViewAccess },
  );
  const members = project ? membersViaProject : membersViaOrg;

  const {
    deleteMembership,
    isPending: isDeletingMember,
    error: deleteMemberError,
    handleDialogDismiss: handleDeleteDialogDismiss,
  } = useDeleteOrgMembership({ orgId });

  const updateOrgRole = api.members.updateOrgMembership.useMutation({
    onSuccess: (data) => {
      utils.members.invalidate();
      if (data.userId === session.data?.user?.id) session.update();
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "members"),
  });

  const updateProjectRole = api.members.updateProjectRole.useMutation({
    onSuccess: (data) => {
      utils.members.invalidate();
      if (data.userId === session.data?.user?.id) session.update();
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "members"),
  });

  const tableData = useMemo<AsyncTableData<MembersSettingsTableRow[]>>(() => {
    if (members.isPending) return { status: "loading" };
    if (members.isError)
      return { status: "error", error: members.error.message };

    if (project) {
      return {
        status: "success",
        data: safeExtract(membersViaProject.data, "memberships", []).map(
          (membership) => convertToTableRow(membership, null, null),
        ),
      };
    }

    return {
      status: "success",
      data: safeExtract(membersViaOrg.data, "memberships", []).map(
        (membership) =>
          convertToTableRow(
            membership,
            membership.featurePreviews,
            membership.featurePreviewManagement,
          ),
      ),
    };
  }, [
    members.error,
    members.isError,
    members.isPending,
    membersViaOrg.data,
    membersViaProject.data,
    project,
  ]);

  const activeOrgRoleErrors = useMemo(
    () => scopedErrorsFor(orgRoleErrors, orgId),
    [orgRoleErrors, orgId],
  );
  const activeProjectRoleErrors = useMemo(
    () =>
      project
        ? scopedErrorsFor(projectRoleErrors, project.id)
        : EMPTY_ERROR_MAP,
    [project, projectRoleErrors],
  );

  const runRoleUpdate = async ({
    member,
    confirmSelfMessage,
    errorKey,
    fallbackErrorMessage,
    setErrors,
    setUpdating,
    mutate,
  }: {
    member: MembersSettingsTableRow;
    confirmSelfMessage: string;
    errorKey: string;
    fallbackErrorMessage: string;
    setErrors: Dispatch<SetStateAction<Map<string, string>>>;
    setUpdating: Dispatch<SetStateAction<Set<string>>>;
    mutate: () => Promise<unknown>;
  }) => {
    if (
      member.meta.userId === session.data?.user?.id &&
      !confirm(confirmSelfMessage)
    ) {
      return false;
    }
    const membershipId = member.meta.orgMembershipId;
    setErrors((current) => {
      if (!current.has(errorKey)) return current;
      const next = new Map(current);
      next.delete(errorKey);
      return next;
    });
    setUpdating((current) => new Set(current).add(membershipId));
    try {
      await mutate();
      return true;
    } catch (error) {
      if (isGroupsEnabled) {
        throw error;
      }
      setErrors((current) =>
        new Map(current).set(
          errorKey,
          formatActionError(error, fallbackErrorMessage),
        ),
      );
      reportNonTrpcError(error, "members");
      return false;
    } finally {
      setUpdating((current) => {
        const next = new Set(current);
        next.delete(membershipId);
        return next;
      });
    }
  };

  const handleUpdateOrgRole = (member: MembersSettingsTableRow, role: Role) => {
    const membershipId = member.meta.orgMembershipId;
    return runRoleUpdate({
      member,
      confirmSelfMessage:
        "Are you sure that you want to change your own organization role?",
      errorKey: `${orgId}:${membershipId}`,
      fallbackErrorMessage: "Couldn't update organization role. Try again.",
      setErrors: setOrgRoleErrors,
      setUpdating: setUpdatingOrgRoleMembershipIds,
      mutate: () =>
        updateOrgRole.mutateAsync({
          orgId,
          orgMembershipId: membershipId,
          role,
        }),
    });
  };

  const handleUpdateProjectRole = async (
    member: MembersSettingsTableRow,
    projectRole: Role,
  ) => {
    if (!project || projectRole === "AI_GATEWAY") return false;
    const membershipId = member.meta.orgMembershipId;
    return runRoleUpdate({
      member,
      confirmSelfMessage:
        "Are you sure that you want to change your own project role?",
      errorKey: `${project.id}:${membershipId}`,
      fallbackErrorMessage: "Couldn't update project role. Try again.",
      setErrors: setProjectRoleErrors,
      setUpdating: setUpdatingProjectRoleMembershipIds,
      mutate: () =>
        updateProjectRole.mutateAsync({
          orgId,
          orgMembershipId: membershipId,
          projectId: project.id,
          userId: member.meta.userId,
          projectRole,
        }),
    });
  };

  if (project ? !hasProjectViewAccess : !hasOrgViewAccess) {
    return (
      <Banner title="Access denied">
        You do not have permission to view members of this organization.
      </Banner>
    );
  }

  return (
    <DialogController<MembersSettingsTableRow>
      onBeforeClose={() => !isDeletingMember}
      onDismiss={handleDeleteDialogDismiss}
      renderDialog={({ state: member, closeDialog }) => {
        const isCurrentUser = member.meta.userId === session.data?.user?.id;
        const memberLabel = member.user.name || member.email || "this member";

        return (
          <RemoveMemberDialog
            memberLabel={memberLabel}
            isCurrentUser={isCurrentUser}
            isPending={isDeletingMember}
            error={deleteMemberError}
            onConfirm={() => {
              deleteMembership({
                orgMembershipId: member.meta.orgMembershipId,
                isCurrentUser,
                onSuccess: closeDialog,
              });
            }}
          />
        );
      }}
    >
      {({ openDialog: openRemoveMemberDialog }) => (
        <ConnectedCreateProjectMemberDialogController
          target={{ orgId, project }}
          surface="members_settings"
        >
          {({ hasAccess, hasOnlySingleProjectAccess, openInviteDialog }) => (
            <MembersSettingsTable
              orgId={orgId}
              project={project}
              currentUserId={session.data?.user?.id}
              hasOrgCudAccess={hasOrgCudAccess}
              canSeeOrgGroups={canSeeOrgGroups}
              canSeeProjectGroups={canSeeProjectGroups}
              hasProjectCudAccess={hasProjectCudAccess}
              canManageOrgOwnership={canManageOrgOwnership}
              canManageProjectOwnership={canManageProjectOwnership}
              orgOwnerCount={members.data?.orgOwnerCount}
              isAiGatewayEnabled={isAiGatewayEnabled}
              isGroupsEnabled={isGroupsEnabled}
              projectRolesEntitlement={projectRolesEntitlement}
              showFeaturePreviews={
                !project &&
                hasOrgCudAccess &&
                orgId !== env.NEXT_PUBLIC_DEMO_ORG_ID
              }
              updatingOrgRoleMembershipIds={updatingOrgRoleMembershipIds}
              updatingProjectRoleMembershipIds={
                updatingProjectRoleMembershipIds
              }
              orgRoleErrors={activeOrgRoleErrors}
              projectRoleErrors={activeProjectRoleErrors}
              onDelete={openRemoveMemberDialog}
              onUpdateOrgRole={handleUpdateOrgRole}
              onUpdateProjectRole={handleUpdateProjectRole}
              data={tableData}
              loadingRowCount={paginationState.pageSize}
              search={{
                value: searchQuery ?? "",
                onChange: (value) => setSearchQuery(value || null),
              }}
              roleFilter={{
                value: roles,
                onChange: (value) =>
                  setRolesParam(value.length > 0 ? value : null),
              }}
              toolbarActions={[
                {
                  id: "add-member",
                  label: hasOnlySingleProjectAccess
                    ? "Add project member"
                    : "Add new member",
                  variant: "secondary",
                  hasAccess,
                  icon: <PlusIcon size="base" aria-hidden="true" />,
                  "aria-haspopup": "dialog",
                  onClick: (event) => openInviteDialog(event.currentTarget),
                },
                ...(isGroupsEnabled && project && hasOrgCudAccess
                  ? [
                      {
                        id: "org-members",
                        label: "Organization members",
                        variant: "outline" as const,
                        href: `/organization/${orgId}/settings/members`,
                      },
                    ]
                  : []),
              ]}
              pagination={{
                mode: "offset",
                totalCount: members.data?.totalCount ?? null,
                onChange: (state) => {
                  setPageIndex(state.pageIndex);
                  setPageSize(state.pageSize);
                },
                state: paginationState,
              }}
            />
          )}
        </ConnectedCreateProjectMemberDialogController>
      )}
    </DialogController>
  );
}

function scopedErrorsFor(
  errors: ReadonlyMap<string, string>,
  scopeId: string,
): ReadonlyMap<string, string> {
  if (errors.size === 0) return EMPTY_ERROR_MAP;
  const prefix = `${scopeId}:`;
  const scoped = new Map<string, string>();
  for (const [key, message] of errors) {
    if (key.startsWith(prefix)) {
      scoped.set(key.slice(prefix.length), message);
    }
  }
  return scoped.size > 0 ? scoped : EMPTY_ERROR_MAP;
}

function isRole(value: string | null): value is Role {
  return value !== null && Object.hasOwn(organizationRoleAccessRights, value);
}

function convertToTableRow(
  membership:
    | RouterOutput["members"]["allFromOrg"]["memberships"][number]
    | RouterOutput["members"]["allFromProject"]["memberships"][number],
  featurePreviews: MembersSettingsTableRow["featurePreviews"],
  featurePreviewManagement: MembersSettingsTableRow["featurePreviewManagement"],
): MembersSettingsTableRow {
  return {
    meta: { userId: membership.userId, orgMembershipId: membership.id },
    email: membership.user.email,
    user: { image: membership.user.image, name: membership.user.name },
    providers:
      membership.user.accounts?.map(
        (account: { provider: string }) => account.provider,
      ) ?? [],
    createdAt: membership.createdAt,
    orgRole: membership.role,
    projectRole: membership.projectRole,
    groupRoles: membership.groupRoles,
    featurePreviews,
    featurePreviewManagement,
  };
}
