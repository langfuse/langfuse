import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { EvalTargetObject } from "@langfuse/shared";

import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { findUnreadableAssignments } from "@/src/features/evals/v2/stores/createRuleSetupStore";
import type { EvalTargetEventMap } from "@/src/features/evals/v2/types/evalOnboardingAnalytics";
import type { RuleSetupStore } from "@/src/features/evals/v2/types/rules";
import { useViewCapture } from "@/src/features/posthog-analytics/useViewCapture";

type TargetMismatchSurface =
  EvalTargetEventMap["evaluation_rules:target_mismatch_shown"]["surface"];

// Called by the store owner: the evaluators step unmounts while collapsed.
export function useTargetMismatchCapture({
  store,
  surface,
  targetObject,
}: {
  store: RuleSetupStore;
  surface: TargetMismatchSurface;
  targetObject: EvalTargetObject;
}) {
  const capture = useEvalCapture();
  const mismatchedEvaluatorIds = useStore(
    store,
    useShallow((state) =>
      findUnreadableAssignments(state).map(({ evaluatorId }) => evaluatorId),
    ),
  );
  useViewCapture(mismatchedEvaluatorIds, (evaluatorId) => {
    const assignment = store
      .getState()
      .assignments.find((candidate) => candidate.evaluatorId === evaluatorId);
    if (!assignment) return;
    capture("evaluation_rules:target_mismatch_shown", {
      targetObject,
      evaluatorType: assignment.evaluatorType,
      // Every mismatch disables Save and Run.
      isBlocking: true,
      surface,
    });
  });
}
