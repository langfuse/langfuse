import { useState } from "react";
import { EvalTargetObject } from "@langfuse/shared";

import { EvaluatorTestStripView } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorTestStrip/EvaluatorTestStripView";
import { toTestResultPanelState } from "@/src/features/evals/v2/fns/evaluatorTesting/toTestResultPanelState";
import { useEvaluatorSessionSample } from "@/src/features/evals/v2/hooks/useEvaluatorSessionSample";
import { useEvaluatorTestAvailability } from "@/src/features/evals/v2/hooks/useEvaluatorTestAvailability";
import { useSampleTracePeekNavigation } from "@/src/features/evals/v2/hooks/useSampleTracePeekNavigation";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

/** Connects the test strip to the setup store and the test availability check. */
export function EvaluatorTestStrip({
  projectId,
  sessionWindow,
  testResult,
  testPending,
  onRunTest,
}: {
  projectId: string;
  sessionWindow: AbsoluteTimeRange;
  testResult: unknown;
  testPending: boolean;
  onRunTest: () => void;
}) {
  const type = useEvaluatorSetupStore((state) => state.type);
  const isSessionTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.SESSION_TRANSCRIPT,
  );
  const setSelectedSession = useEvaluatorSetupStore(
    (state) => state.actions.setSelectedSession,
  );
  const sessionSample = useEvaluatorSessionSample({ projectId, sessionWindow });
  const disabledReason = useEvaluatorTestAvailability({
    projectId,
    sessionWindow,
  });
  const { openPeek } = useSampleTracePeekNavigation(projectId);
  const [open, setOpen] = useState(false);
  const executionTraceId =
    testResult &&
    typeof testResult === "object" &&
    "executionTraceId" in testResult &&
    typeof testResult.executionTraceId === "string"
      ? testResult.executionTraceId
      : null;
  const panelState = toTestResultPanelState({
    type,
    // A re-run keeps the previous result on screen until the new one lands.
    isPending: testPending && !testResult,
    result: testResult,
  });

  return (
    <EvaluatorTestStripView
      open={open}
      onOpenChange={setOpen}
      state={panelState}
      testResult={testResult}
      isPending={testPending}
      disabledReason={disabledReason}
      onRunTest={() => {
        // The run reads the picked session, so pin the one on screen, which may be the newest match.
        if (isSessionTarget) setSelectedSession(sessionSample.session);
        setOpen(true);
        onRunTest();
      }}
      executionTraceId={executionTraceId}
      onOpenExecutionTrace={openPeek}
    />
  );
}
