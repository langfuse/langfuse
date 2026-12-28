import { type Role } from "@langfuse/shared";
import { type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ConnectedCreateProjectMemberDialog } from "@/src/features/rbac/components/ConnectedCreateProjectMemberDialog";
import {
  useEntitlementLimit,
  useHasEntitlement,
} from "@/src/features/entitlements/hooks";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { getSeatState } from "@/src/features/rbac/fns/getSeatState";
import type { MemberInviteSurface } from "@/src/features/rbac/types/memberInviteAnalytics";
import { api } from "@/src/utils/api";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";

type ConnectedCreateProjectMemberDialogControllerProps = {
  /** The organization and project to invite to. */
  target: {
    orgId: string;
    project: { id: string; name: string } | undefined;
  };
  /** Where the dialog is placed, for the invite funnel's events. */
  surface: MemberInviteSurface;
  /** The organization role the dialog opens with; Member unless named. */
  defaultOrgRole?: Role;
  children: (control: {
    hasAccess: boolean;
    hasOnlySingleProjectAccess: boolean;
    openInviteDialog: (opener: HTMLElement) => void;
  }) => ReactNode;
};

/**
 * The whole invite flow behind any trigger: access, seats, the request and
 * its events. The caller supplies the trigger when opening the dialog.
 */
export function ConnectedCreateProjectMemberDialogController(
  props: Omit<ConnectedCreateProjectMemberDialogControllerProps, "target"> &
    Partial<Pick<ConnectedCreateProjectMemberDialogControllerProps, "target">>,
) {
  if (!props.target) return <RouteInviteDialogController {...props} />;
  return <TargetedInviteDialogController {...props} target={props.target} />;
}

function RouteInviteDialogController(
  props: Omit<ConnectedCreateProjectMemberDialogControllerProps, "target">,
) {
  const { organization, project } = useQueryProjectOrOrganization();
  return (
    <TargetedInviteDialogController
      {...props}
      target={{ orgId: organization?.id ?? "", project: project ?? undefined }}
    />
  );
}

function TargetedInviteDialogController({
  target,
  surface,
  defaultOrgRole,
  children,
}: ConnectedCreateProjectMemberDialogControllerProps) {
  const { orgId, project } = target;
  const hasOrgAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationMembers:CUD",
  });
  const hasProjectAccess = useHasProjectAccess({
    projectId: project?.id,
    scope: "projectMembers:CUD",
  });
  const hasProjectRoleEntitlement = useHasEntitlement("rbac-project-roles");
  const hasOnlySingleProjectAccess =
    !hasOrgAccess && hasProjectAccess && hasProjectRoleEntitlement;
  const hasAccess = hasOrgAccess || hasOnlySingleProjectAccess;

  const orgMemberLimit = useEntitlementLimit("organization-member-count");
  const seatCountInput = { orgId, page: 0, limit: 1 };

  const utils = api.useUtils();
  const createProjectMemberMutation = api.members.create.useMutation({
    onSuccess: () => utils.members.invalidate(),
    // The form owns error presentation; avoid a duplicate global toast.
    onError: () => undefined,
  });
  const capture = usePostHogClientCapture();

  // Waits for the seat counts, so a limited plan never reports "none".
  async function captureDialogOpen() {
    if (typeof orgMemberLimit !== "number") {
      capture("members:invite_dialog_open", {
        surface,
        hasUsageLimit: false,
        seatState: "none",
      });
      return;
    }
    const [members, invites] = await Promise.all([
      utils.members.allFromOrg.ensureData(seatCountInput),
      utils.members.allInvitesFromOrg.ensureData(seatCountInput),
    ]);
    capture("members:invite_dialog_open", {
      surface,
      hasUsageLimit: true,
      seatState: getSeatState(
        { used: members.totalCount + invites.totalCount, max: orgMemberLimit },
        0,
      ),
    });
  }

  return (
    <DialogController
      renderDialog={({ closeDialog }) => (
        <ConnectedCreateProjectMemberDialog
          orgId={orgId}
          surface={surface}
          closeDialog={closeDialog}
          project={project}
          defaultOrgRole={defaultOrgRole}
          createProjectMemberMutation={createProjectMemberMutation}
        />
      )}
    >
      {({ openDialogFrom }) =>
        children({
          hasAccess,
          hasOnlySingleProjectAccess,
          openInviteDialog: (opener) => {
            openDialogFrom(opener);
            // A failed count is already reported by the query cache.
            captureDialogOpen().catch(() => undefined);
          },
        })
      }
    </DialogController>
  );
}
