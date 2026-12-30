import { useState } from "react";
import { EvalTargetObject } from "@langfuse/shared";

import type { RuleSetupStoreState } from "@/src/features/evals/v2/types/rules";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import {
  api,
  reportTrpcErrorWithoutToast,
  type RouterOutputs,
} from "@/src/utils/api";

/** Saves the draft's idle time for the whole project, if it was edited. */
export function useSaveRuleIdleTime(projectId: string) {
  const utils = api.useUtils();
  const [error, setError] = useState<string | null>(null);
  const options = {
    onSuccess: (
      saved: RouterOutputs["evalsV2"]["rules"]["tracingReadinessSettings"],
    ) =>
      utils.evalsV2.rules.tracingReadinessSettings.setData(
        { projectId },
        saved,
      ),
    onError: (cause: unknown) => {
      reportTrpcErrorWithoutToast(cause, "evals");
      setError(formatActionError(cause, "Could not save the idle time."));
    },
  };
  const saveTrace =
    api.evalsV2.rules.saveTracingReadinessSettings.useMutation(options);
  const saveSession =
    api.evalsV2.rules.saveSessionIdleTime.useMutation(options);

  return {
    isPending: saveTrace.isPending || saveSession.isPending,
    error,
    saveIdleTime: async ({
      targetObject,
      idleSeconds,
      actions,
    }: Pick<
      RuleSetupStoreState,
      "targetObject" | "idleSeconds" | "actions"
    >) => {
      setError(null);
      if (idleSeconds === null) return;
      const idleMs = idleSeconds === "" ? null : Number(idleSeconds) * 1000;
      if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
        await saveSession.mutateAsync({ projectId, sessionIdleMs: idleMs });
      } else {
        await saveTrace.mutateAsync({ projectId, traceIdleMs: idleMs });
      }
      actions.setIdleSeconds(null);
    },
  };
}
