import { useState } from "react";

import { type NewGroup } from "@/src/features/groups/components/CreateGroupDialog";
import { isGroupRole } from "@/src/features/groups/groupRoles";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export function useCreateGroup({
  orgId,
  onDone,
  onPartlySaved,
}: {
  orgId: string;
  onDone: () => void;
  /** Called with the new group when its role or members could not be saved; the failure itself is toasted. */
  onPartlySaved: (group: { id: string }) => void;
}) {
  const utils = api.useUtils();
  const create = api.groups.create.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, "groups"),
  });
  const setOrgRole = api.groups.setOrgRole.useMutation();
  const addMembers = api.groups.addMembers.useMutation();
  // Spans the three mutations and the refetch, so the new group is listed before it opens.
  const [isSaving, setIsSaving] = useState(false);

  const submit = async ({ displayName, role, userIds }: NewGroup) => {
    setIsSaving(true);
    try {
      const group = await create.mutateAsync({ orgId, displayName });
      const results = await Promise.allSettled([
        isGroupRole(role)
          ? setOrgRole.mutateAsync({ orgId, groupId: group.id, role })
          : undefined,
        userIds.length > 0
          ? addMembers.mutateAsync({ orgId, groupId: group.id, userIds })
          : undefined,
      ]);
      await utils.groups.invalidate().catch(() => undefined);
      utils.members.invalidate().catch(() => undefined);
      onDone();
      if (results.some((result) => result.status === "rejected")) {
        onPartlySaved(group);
      }
    } catch (error) {
      // The create error shows in the dialog.
      reportNonTrpcError(error, "groups");
    } finally {
      setIsSaving(false);
    }
  };

  return { submit, isSaving, error: create.error?.message };
}
