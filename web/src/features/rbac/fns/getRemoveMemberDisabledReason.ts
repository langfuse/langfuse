import { type Role } from "@langfuse/shared";

/** Returns a plain-language reason when the viewer cannot remove or leave an org membership. */
export function getRemoveMemberDisabledReason({
  memberOrgRole,
  isCurrentUser,
  hasOrgCudAccess,
  canManageOrgOwnership,
  orgOwnerCount,
}: {
  memberOrgRole: Role;
  isCurrentUser: boolean;
  hasOrgCudAccess: boolean;
  canManageOrgOwnership: boolean;
  orgOwnerCount?: number;
}): string | undefined {
  if (!hasOrgCudAccess && !isCurrentUser) {
    return "You don't have permission to remove organization members.";
  }

  if (memberOrgRole === "OWNER" && !canManageOrgOwnership) {
    return "Only organization owners can remove an owner.";
  }

  if (
    memberOrgRole === "OWNER" &&
    orgOwnerCount !== undefined &&
    orgOwnerCount <= 1
  ) {
    return isCurrentUser
      ? "Assign another owner before leaving the organization."
      : "Assign another owner before removing the last organization owner.";
  }

  return undefined;
}
