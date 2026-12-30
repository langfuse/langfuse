import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

/** useAddGroupMembers adds organization members to a group. */
export function useAddGroupMembers() {
  const utils = api.useUtils();
  return api.groups.addMembers.useMutation({
    onSuccess: () => {
      utils.groups.invalidate().catch(() => undefined);
      utils.members.invalidate().catch(() => undefined);
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "groups"),
  });
}
