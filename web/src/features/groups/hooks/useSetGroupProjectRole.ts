import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

/** useSetGroupProjectRole sets or removes a group's role on a project. */
export function useSetGroupProjectRole() {
  const utils = api.useUtils();
  return api.groups.setProjectRole.useMutation({
    onSuccess: () => {
      utils.groups.invalidate().catch(() => undefined);
      utils.members.invalidate().catch(() => undefined);
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "groups"),
  });
}
