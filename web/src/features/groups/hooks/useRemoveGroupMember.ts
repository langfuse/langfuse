import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

/** useRemoveGroupMember removes a member from a group. */
export function useRemoveGroupMember() {
  const utils = api.useUtils();
  return api.groups.removeMember.useMutation({
    onSuccess: () => {
      utils.groups.invalidate().catch(() => undefined);
      utils.members.invalidate().catch(() => undefined);
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "groups"),
  });
}
