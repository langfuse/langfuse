import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

/** useSetGroupOrgRole sets or removes a group's organization role. */
export function useSetGroupOrgRole() {
  const utils = api.useUtils();
  return api.groups.setOrgRole.useMutation({
    onSuccess: () => {
      utils.groups.invalidate().catch(() => undefined);
      utils.members.invalidate().catch(() => undefined);
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "groups"),
  });
}
