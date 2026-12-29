import { EvalTargetObject } from "@langfuse/shared";

import type { RuleSetupStoreState } from "@/src/features/evals/v2/types/rules";
import { api, type RouterOutputs } from "@/src/utils/api";

/** Saves the draft's idle time for the whole project, if it was edited. */
export function useSaveRuleIdleTime(projectId: string) {
  const utils = api.useUtils();
  const onSuccess = (
    saved: RouterOutputs["evalsV2"]["rules"]["tracingReadinessSettings"],
  ) =>
    utils.evalsV2.rules.tracingReadinessSettings.setData({ projectId }, saved);
  const saveTrace = api.evalsV2.rules.saveTracingReadinessSettings.useMutation({
    onSuccess,
  });
  const saveSession = api.evalsV2.rules.saveSessionIdleTime.useMutation({
    onSuccess,
  });

  return {
    isPending: saveTrace.isPending || saveSession.isPending,
    saveIdleTime: async ({
      targetObject,
      idleSeconds,
      actions,
    }: Pick<
      RuleSetupStoreState,
      "targetObject" | "idleSeconds" | "actions"
    >) => {
      if (idleSeconds === null) return;
      const idleMs = Number(idleSeconds) * 1000;
      if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
        await saveSession.mutateAsync({ projectId, sessionIdleMs: idleMs });
      } else {
        await saveTrace.mutateAsync({ projectId, traceIdleMs: idleMs });
      }
      actions.setIdleSeconds(null);
    },
  };
}
